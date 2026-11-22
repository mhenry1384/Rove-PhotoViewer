// Increments the app's integer version (stored as N.0.0, since MSI/Tauri
// require semver) in package.json, tauri.conf.json, and Cargo.toml.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const files = {
  pkg: join(root, "package.json"),
  conf: join(root, "src-tauri", "tauri.conf.json"),
  cargo: join(root, "src-tauri", "Cargo.toml"),
};

const pkg = JSON.parse(readFileSync(files.pkg, "utf8"));
const next = `${parseInt(pkg.version, 10) + 1}.0.0`;

const replaceJsonVersion = (path) => {
  const text = readFileSync(path, "utf8");
  writeFileSync(path, text.replace(/"version":\s*"[^"]*"/, `"version": "${next}"`));
};
replaceJsonVersion(files.pkg);
replaceJsonVersion(files.conf);

const cargo = readFileSync(files.cargo, "utf8");
writeFileSync(files.cargo, cargo.replace(/^version = "[^"]*"/m, `version = "${next}"`));

console.log(`Version bumped to v${parseInt(next, 10)} (${next})`);
