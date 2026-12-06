"use strict";

// Live updates for the requests page.
//
// The requests themselves live on the server; this socket only says "something
// changed", so a card moves to Approved (or a new answer appears) without the
// broker pressing Refresh. If the socket cannot connect, or drops, the page
// keeps working: it re-reads the list on every reconnect and on a timer, so a
// missed message costs nothing but a few seconds.
//
// Protocol (see Users/websocket.js on the server):
//   -> { type: "auth", token }
//   <- { type: "auth_ok", username } | { type: "auth_error", error }
//   <- { type: "request_new" | "request_updated", data: request }
//   <- { type: "request_deleted", data: { id, brokerId } }
//   -> { type: "ping", ts }   <- { type: "pong", ts }

const REALTIME_PING_MS = 25000;
const REALTIME_MAX_DELAY_MS = 30000;

/**
 * Open the broker session socket.
 *
 * @param {{url: string, token: string, onMessage?: Function,
 *   onStatus?: Function}} options
 * @returns {{close: Function, isReady: Function, send: Function}}
 */
function connectBrokerRealtime(options) {
  const { url, token } = options || {};
  const onMessage = typeof options?.onMessage === "function" ? options.onMessage : () => {};
  const onStatus = typeof options?.onStatus === "function" ? options.onStatus : () => {};

  let ws = null;
  let closed = false;
  let authed = false;
  let delay = 1000;
  let reconnectTimer = null;
  let pingTimer = null;

  function clearTimers() {
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = null;
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = null;
  }

  function scheduleReconnect() {
    if (closed) return;
    clearTimers();
    const wait = Math.min(delay, REALTIME_MAX_DELAY_MS);
    delay = Math.min(delay * 2, REALTIME_MAX_DELAY_MS);
    reconnectTimer = setTimeout(connect, wait);
  }

  function connect() {
    if (closed || ws) return;
    try {
      ws = new WebSocket(url);
    } catch (err) {
      console.warn("Could not open the live connection:", err);
      scheduleReconnect();
      return;
    }

    ws.addEventListener("open", () => {
      try {
        ws.send(JSON.stringify({ type: "auth", token }));
      } catch (err) {
        console.warn("Could not authenticate the live connection:", err);
      }
    });

    ws.addEventListener("message", (event) => {
      let message = null;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!message || !message.type) return;

      if (message.type === "auth_ok") {
        authed = true;
        delay = 1000;
        onStatus("connected");
        if (!pingTimer) {
          pingTimer = setInterval(() => {
            try {
              if (ws && ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: "ping", ts: Date.now() }));
              }
            } catch {
              // the close handler reconnects
            }
          }, REALTIME_PING_MS);
        }
        return;
      }

      if (message.type === "auth_error") {
        // The token is gone: the session is over, the login form explains why.
        closed = true;
        clearTimers();
        onStatus("unauthorized");
        return;
      }

      if (message.type === "pong") return;
      onMessage(message);
    });

    ws.addEventListener("close", () => {
      ws = null;
      authed = false;
      if (pingTimer) clearInterval(pingTimer);
      pingTimer = null;
      onStatus("disconnected");
      scheduleReconnect();
    });

    ws.addEventListener("error", () => {
      // A close event always follows; nothing to do here.
    });
  }

  connect();

  return {
    close() {
      closed = true;
      clearTimers();
      try {
        if (ws) ws.close();
      } catch {
        // already closed
      }
      ws = null;
    },
    isReady() {
      return Boolean(authed && ws && ws.readyState === WebSocket.OPEN);
    },
    send(payload) {
      try {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify(payload));
          return true;
        }
      } catch {
        // fall through
      }
      return false;
    },
  };
}
