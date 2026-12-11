// Creates (or finalizes) the GitHub release for the version in package.json and
// then runs electron-builder, forwarding every argument it was given.
//
// Why this step exists
// --------------------
// electron-builder 26 creates one GitHubPublisher per published artifact, and it
// fills its publisher cache only after an `await`
// (app-builder-lib `PublishManager#getOrCreatePublisher`). The NSIS installer and
// its .blockmap are published in the same tick, so two publishers get created and
// each one independently calls "create release" for the same tag. GitHub answers
// the loser with
//     422 "Published releases must have a valid tag"
// and the build aborts after the first artifact, leaving a release that only has
// a .blockmap: no .exe and no latest.yml (electron-updater reads latest.yml, so
// auto-update stays broken even though the release "exists").
//
// Creating the published release here first means every publisher finds it with
// GET /releases and uploads into it - no "create" call, no race, no 422.
//
// EP_GH_IGNORE_TIME is exported for electron-builder so that re-running a version
// whose release is already older than two hours re-uploads the assets instead of
// silently skipping publishing.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const projectPkg = readJson(path.join(projectDir, "package.json"));

const publishTargets = projectPkg.build?.publish;
const githubOptions = (Array.isArray(publishTargets) ? publishTargets : []).find(
  (it) => (typeof it === "string" ? it : it?.provider) === "github"
);

// Same tag electron-builder would compute (builder-util-runtime githubTagPrefix).
const tagPrefixFor = (options) => {
  if (options?.tagNamePrefix) return options.tagNamePrefix;
  return (options?.vPrefixedTagName ?? true) ? "v" : "";
};

const runElectronBuilder = async () => {
  const builderDir = path.join(projectDir, "node_modules", "electron-builder");
  const builderPkg = readJson(path.join(builderDir, "package.json"));
  const cli = path.resolve(builderDir, builderPkg.bin["electron-builder"]);

  const args = process.argv.slice(2);
  const env = { ...process.env };
  if (githubOptions != null) {
    // Always overwrite the assets of an existing release for this version.
    env.EP_GH_IGNORE_TIME = "true";
  }

  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, ...(args.length > 0 ? args : ["--publish", "always"])], {
      cwd: projectDir,
      stdio: "inherit",
      env,
    });
    child.on("error", (err) => {
      console.error(`cannot start electron-builder: ${err.message}`);
      resolve(1);
    });
    child.on("exit", (code, signal) => resolve(signal != null ? 1 : (code ?? 1)));
  });
};

const ensureRelease = async () => {
  if (githubOptions == null) {
    console.log("no GitHub publish target configured - leaving the release alone");
    return;
  }

  const { owner, repo } = githubOptions;
  if (!owner || !repo) {
    throw new Error('the "build.publish" GitHub target needs "owner" and "repo" to publish');
  }

  const token = (process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "").trim();
  if (token.length === 0) {
    throw new Error('GH_TOKEN (or GITHUB_TOKEN) is not set - it is required to publish the release');
  }

  const version = projectPkg.version;
  const tag = `${tagPrefixFor(githubOptions)}${version}`;
  const apiBase = `${githubOptions.protocol || "https"}://${githubOptions.host || "api.github.com"}`;

  const request = async (method, urlPath, body) => {
    const response = await fetch(`${apiBase}${urlPath}`, {
      method,
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "user-agent": "broker-client-release",
        "x-github-api-version": "2022-11-28",
        ...(body == null ? {} : { "content-type": "application/json" }),
      },
      body: body == null ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok && response.status !== 404) {
      throw new Error(`${method} ${urlPath} failed with ${response.status}: ${text}`);
    }
    return { status: response.status, data: text.length === 0 ? null : JSON.parse(text) };
  };

  const existing = await request("GET", `/repos/${owner}/${repo}/releases/tags/${encodeURIComponent(tag)}`);

  if (existing.status === 200) {
    if (existing.data.draft) {
      // A previous run left a draft behind: publish it so electron-updater can see it.
      await request("PATCH", `/repos/${owner}/${repo}/releases/${existing.data.id}`, {
        draft: false,
        prerelease: false,
      });
      console.log(`published the draft GitHub release ${tag}`);
    } else {
      console.log(`GitHub release ${tag} already exists`);
    }
    return;
  }

  const created = await request("POST", `/repos/${owner}/${repo}/releases`, {
    tag_name: tag,
    name: version,
    draft: false,
    prerelease: false,
  });
  console.log(`created the GitHub release ${tag} (${created.data.html_url})`);
};

let exitCode = 0;
try {
  await ensureRelease();
  exitCode = await runElectronBuilder();
} catch (err) {
  console.error(`cannot prepare the GitHub release: ${err.message}`);
  exitCode = 1;
}
process.exitCode = exitCode;
