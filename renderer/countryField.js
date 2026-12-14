"use strict";

// ---------------------------------------------------------------------------
// A dropdown you can type into (country, make, model, colour…)
// ---------------------------------------------------------------------------
// A value that must come from a fixed list - a country the Bulins form matches
// by name, a make/model/colour it offers - is not free text, and a native
// <select> leaves the broker scrolling through hundreds of entries. This field
// is a small combobox: the list opens under the input and shrinks as the broker
// types.
//
// The wrapper's `.value` is the option's value - the same shape the other form
// controls have - while the input shows the readable label. `setOptions()` lets a
// dependent field (the model list of the chosen make) be replaced without being
// rebuilt. Everything is plain DOM and no external code: the page loads it like
// dateField.js.
//
// The `country-*` class names are kept for the styles that already paint this
// control; the field is generic now and requestFields.js uses it for the vehicle
// lists too.

function countryFieldNormalize(value) {
  return String(value === undefined || value === null ? "" : value)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ı/g, "i")
    .replace(/\s+/g, " ")
    .trim();
}

/** Whether one country option matches what the broker typed. */
function countryFieldMatches(option, query) {
  const needle = countryFieldNormalize(query);
  if (!needle) return true;
  if (!option) return false;
  return (
    countryFieldNormalize(option.value).includes(needle) ||
    countryFieldNormalize(option.label).includes(needle) ||
    countryFieldNormalize(option.code).includes(needle) ||
    (Array.isArray(option.aliases) ? option.aliases : []).some((alias) =>
      countryFieldNormalize(alias).includes(needle)
    )
  );
}

/** The options that match `query`, an exact name or code first. */
function countryFieldFilter(options, query) {
  const list = Array.isArray(options) ? options : [];
  const needle = countryFieldNormalize(query);
  const matched = list.filter((option) => countryFieldMatches(option, query));
  if (!needle) return matched;
  const exact = (option) =>
    countryFieldNormalize(option.code) === needle ||
    countryFieldNormalize(option.value) === needle;
  return matched
    .map((option, index) => ({ option, index, exact: exact(option) }))
    .sort((a, b) => {
      if (a.exact !== b.exact) return a.exact ? -1 : 1;
      return a.index - b.index;
    })
    .map((entry) => entry.option);
}

function countryFieldNode(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

/** Drop the popups whose field was re-rendered away (a language change). */
function pruneCountryFieldPopups() {
  if (typeof document === "undefined" || !document.body) return;
  for (const node of Array.from(document.querySelectorAll(".country-popup"))) {
    if (!node.fieldWrap || !node.fieldWrap.isConnected) {
      if (node.parentNode) node.parentNode.removeChild(node);
    }
  }
}

/**
 * Build the field.
 *
 * @param {{id?: string, options?: Array<{value: string, label: string, code?: string}>,
 *   value?: string, placeholder?: string, noMatch?: string, toggleLabel?: string}} options
 * @returns {HTMLElement}
 */
function createSearchableField(options) {
  const opts = options || {};
  let all = Array.isArray(opts.options) ? opts.options.slice() : [];
  const placeholder = opts.placeholder || "";
  const noMatch = opts.noMatch || "—";
  const toggleLabel = opts.toggleLabel || "▾";

  const wrap = countryFieldNode("span", "country-field");
  const input = countryFieldNode("input", "country-input");
  input.type = "text";
  input.autocomplete = "off";
  input.spellcheck = false;
  if (opts.id) input.id = opts.id;
  if (placeholder) input.placeholder = placeholder;
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-haspopup", "listbox");
  input.setAttribute("aria-expanded", "false");

  const toggle = countryFieldNode("button", "country-toggle", "▾");
  toggle.type = "button";
  toggle.setAttribute("aria-label", toggleLabel);
  toggle.title = toggleLabel;

  wrap.appendChild(input);
  wrap.appendChild(toggle);

  const listboxId = `${opts.id || "country"}-list`;
  input.setAttribute("aria-controls", listboxId);

  const popup = countryFieldNode("div", "country-popup");
  popup.hidden = true;
  const listbox = countryFieldNode("ul", "country-list");
  listbox.id = listboxId;
  listbox.setAttribute("role", "listbox");
  popup.appendChild(listbox);

  let selected = null;
  let committed = null;
  let matches = [];
  let activeIndex = -1;
  let open = false;
  let query = "";

  function displayOf(option) {
    return option ? option.label || option.value : "";
  }

  function findValue(value) {
    const text = String(value === undefined || value === null ? "" : value).trim();
    if (!text) return null;
    return all.find((option) => option.value === text) || null;
  }

  function emitChange() {
    if (typeof Event !== "function") return;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function current() {
    return activeIndex >= 0 && activeIndex < matches.length
      ? matches[activeIndex]
      : null;
  }

  function setActive(index, scroll) {
    if (index < 0 || index >= matches.length) return;
    activeIndex = index;
    for (let i = 0; i < listbox.children.length; i++) {
      const item = listbox.children[i];
      if (!item.classList) continue;
      if (i === index) item.classList.add("is-active");
      else item.classList.remove("is-active");
    }
    input.setAttribute("aria-activedescendant", `${listboxId}-opt-${index}`);
    if (scroll) {
      const item = listbox.children[index];
      if (item && typeof item.scrollIntoView === "function") {
        item.scrollIntoView({ block: "nearest" });
      }
    }
  }

  function renderList() {
    matches = countryFieldFilter(all, query);
    listbox.replaceChildren();
    if (matches.length === 0) {
      activeIndex = -1;
      input.removeAttribute("aria-activedescendant");
      const empty = countryFieldNode("li", "country-empty", noMatch);
      empty.setAttribute("role", "presentation");
      listbox.appendChild(empty);
      return;
    }
    if (activeIndex < 0 || activeIndex >= matches.length) activeIndex = 0;
    matches.forEach((option, index) => {
      const item = countryFieldNode("li", "country-option", displayOf(option));
      item.id = `${listboxId}-opt-${index}`;
      item.setAttribute("role", "option");
      item.setAttribute("data-index", String(index));
      item.setAttribute(
        "aria-selected",
        selected && selected.value === option.value ? "true" : "false"
      );
      listbox.appendChild(item);
    });
    setActive(activeIndex, true);
  }


  function positionList() {
    if (popup.hidden) return;
    if (!wrap.isConnected) {
      closeList();
      return;
    }
    const rect = input.getBoundingClientRect();
    const width = Math.max(220, Math.min(rect.width || 220, 420));
    const maxHeight = 260;
    const below = rect.bottom + 4 + maxHeight <= window.innerHeight - 8;
    const left = Math.min(
      Math.max(8, rect.left),
      Math.max(8, window.innerWidth - width - 8)
    );
    popup.style.width = `${Math.round(width)}px`;
    popup.style.left = `${Math.round(left)}px`;
    popup.style.top = `${Math.round(
      below ? rect.bottom + 4 : Math.max(8, rect.top - maxHeight - 4)
    )}px`;
  }

  function openList() {
    if (open) {
      renderList();
      return;
    }
    pruneCountryFieldPopups();
    if (!popup.parentNode) document.body.appendChild(popup);
    popup.fieldWrap = wrap;
    open = true;
    query = "";
    const foundAt = selected
      ? countryFieldFilter(all, "").findIndex(
          (option) => option.value === selected.value
        )
      : 0;
    activeIndex = foundAt >= 0 ? foundAt : 0;
    popup.hidden = false;
    input.setAttribute("aria-expanded", "true");
    renderList();
    positionList();
    wrap.classList.add("is-open");
    document.addEventListener("mousedown", onDocumentDown, true);
    document.addEventListener("keydown", onDocumentKey, true);
    window.addEventListener("resize", positionList);
    document.addEventListener("scroll", positionList, true);
  }

  function closeList() {
    if (!open) return;
    open = false;
    popup.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    wrap.classList.remove("is-open");
    document.removeEventListener("mousedown", onDocumentDown, true);
    document.removeEventListener("keydown", onDocumentKey, true);
    window.removeEventListener("resize", positionList);
    document.removeEventListener("scroll", positionList, true);
  }

  function selectOption(option) {
    if (!option) return;
    selected = option;
    committed = option;
    input.value = displayOf(option);
    closeList();
    emitChange();
  }

  function cancelTyping() {
    selected = committed;
    input.value = committed ? displayOf(committed) : "";
    query = "";
    closeList();
  }

  function commitTyped() {
    const text = String(input.value || "").trim();
    if (!text) {
      selected = null;
      committed = null;
      input.value = "";
      closeList();
      emitChange();
      return;
    }
    const exact = all.find(
      (option) =>
        countryFieldNormalize(option.value) === countryFieldNormalize(text) ||
        countryFieldNormalize(option.label) === countryFieldNormalize(text) ||
        countryFieldNormalize(option.code) === countryFieldNormalize(text)
    );
    if (exact) {
      selectOption(exact);
      return;
    }
    const found = countryFieldFilter(all, text);
    if (found.length === 1) {
      selectOption(found[0]);
      return;
    }
    cancelTyping();
  }

  function setValue(value, dispatch) {
    const text = String(value === undefined || value === null ? "" : value).trim();
    if (!text) {
      selected = null;
      committed = null;
      input.value = "";
    } else {
      selected = findValue(text) || { value: text, label: text, code: "" };
      committed = selected;
      input.value = displayOf(selected);
    }
    closeList();
    if (dispatch) emitChange();
  }

  /**
   * Replace the offered options - the model list of a newly chosen make.
   *
   * A value that the new list does not contain is dropped, unless `keepValue`
   * asks for it to survive (a correction reopening the form after a language
   * change). The field is never rebuilt, so the broker keeps their caret.
   *
   * @param {Array<{value: string, label: string, code?: string}>} list
   * @param {{keepValue?: boolean, dispatch?: boolean}} [options]
   */
  function setOptions(list, options) {
    const opts = options || {};
    all = Array.isArray(list) ? list.slice() : [];
    if (selected) {
      const found = findValue(selected.value);
      if (found && (opts.keepValue || found.value === selected.value)) {
        selected = found;
        committed = found;
        input.value = displayOf(found);
      } else if (!opts.keepValue) {
        selected = null;
        committed = null;
        input.value = "";
      }
    }
    query = "";
    closeList();
    if (opts.dispatch) emitChange();
  }

  function onDocumentDown(event) {
    if (!open) return;
    const target = event.target;
    if (!target) return;
    if (popup.contains(target) || wrap.contains(target)) return;
    commitTyped();
  }

  function onDocumentKey(event) {
    if (!open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      cancelTyping();
    }
  }


  input.addEventListener("focus", () => {
    if (selected && input.value === displayOf(selected)) {
      try {
        if (typeof input.select === "function") input.select();
        else if (typeof input.setSelectionRange === "function") {
          input.setSelectionRange(0, input.value.length);
        }
      } catch (e) {
        // a field that cannot select its text is still usable
      }
    }
    openList();
  });

  input.addEventListener("click", () => {
    if (!open) openList();
  });

  input.addEventListener("input", () => {
    query = input.value;
    if (!selected || query !== displayOf(selected)) selected = null;
    if (!open) openList();
    activeIndex = 0;
    renderList();
    positionList();
  });

  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        openList();
        return;
      }
      if (matches.length === 0) return;
      const delta = event.key === "ArrowDown" ? 1 : -1;
      let next = activeIndex + delta;
      if (next < 0) next = matches.length - 1;
      if (next >= matches.length) next = 0;
      setActive(next, true);
      return;
    }
    if (event.key === "Home" || event.key === "End") {
      if (!open || matches.length === 0) return;
      event.preventDefault();
      setActive(event.key === "Home" ? 0 : matches.length - 1, true);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (open && current()) selectOption(current());
      else commitTyped();
      return;
    }
    if (event.key === "Escape") {
      if (!open) return;
      event.preventDefault();
      cancelTyping();
      return;
    }
    if (event.key === "Tab") commitTyped();
  });

  input.addEventListener("blur", () => {
    if (open) commitTyped();
  });

  toggle.addEventListener("mousedown", (event) => {
    event.preventDefault();
  });
  toggle.addEventListener("click", () => {
    if (open) {
      cancelTyping();
      return;
    }
    input.focus();
    if (!open) openList();
  });

  popup.addEventListener("mousedown", (event) => {
    event.preventDefault();
  });
  listbox.addEventListener("click", (event) => {
    const target = event.target;
    const item =
      target && typeof target.closest === "function"
        ? target.closest(".country-option")
        : null;
    if (!item) return;
    const index = Number(item.getAttribute("data-index"));
    if (Number.isInteger(index) && matches[index]) selectOption(matches[index]);
  });

  Object.defineProperty(wrap, "value", {
    configurable: true,
    get() {
      return selected ? selected.value : "";
    },
    set(value) {
      setValue(value, false);
    },
  });
  wrap.focus = () => {
    input.focus();
  };
  wrap.open = openList;
  wrap.close = closeList;
  wrap.input = input;
  wrap.textInput = input;
  wrap.setOptions = setOptions;
  wrap.options = () => all.slice();

  setValue(opts.value, false);
  return wrap;
}

/** The country form of the same picker (the name the country code has used). */
function createCountryField(options) {
  return createSearchableField(options);
}

