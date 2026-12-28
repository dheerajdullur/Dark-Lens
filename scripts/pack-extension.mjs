#!/usr/bin/env node
/**
 * DarkLens Chrome Web Store Extension Packager (zero npm dependencies).
 *
 * Reads `version` from `manifest.json` and writes a reproducible PKZIP archive at:
 *   dist/darklens-extension-v<version>.zip
 *
 * Ships ONLY production Chrome MV3 extension files and asserts zero dev/mock/backend
 * or test artifacts enter the bundle.
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

const EXCLUDED_FILES = new Set([
  "ui/dev-harness.js",
  "ui/styles/preview-harness.css",
  "services/mock-data.js",
  "services/mock-adapters.js",
]);

const IGNORED_BASENAMES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

const REQUIRED_ENTRIES = [
  "manifest.json",
  "extension/sidepanel.html",
  "extension/background.js",
  "extension/options.html",
  "services/types.js",
  "services/interfaces.js",
];

const FORBIDDEN_PATTERNS = [
  /(?:^|\/)mock-data\.js$/i,
  /(?:^|\/)mock-adapters\.js$/i,
  /(?:^|\/)dev-harness\.js$/i,
  /(?:^|\/)preview-harness\.css$/i,
  /^backend\//i,
  /^tests\//i,
  /^eval\//i,
  /^demo\//i,
  /^scripts\//i,
  /^deploy\//i,
];

// IEEE 802.3 CRC-32 lookup table
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosDateTime(date) {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const dosTime =
    (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  return { dosDate, dosTime };
}

/**
 * Build a PKZIP-compatible Buffer from `{ name, data, mtime }` records.
 * Uses Deflate (method 8) when it shrinks the payload, otherwise Store (method 0).
 */
function buildZip(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, "utf8");
    const raw = file.data;
    const checksum = crc32(raw);
    const deflated = zlib.deflateRawSync(raw, { level: 9 });
    const useDeflate = deflated.length < raw.length;
    const payload = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const { dosDate, dosTime } = toDosDateTime(file.mtime);

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // Local file header signature
    localHeader.writeUInt16LE(20, 4); // Version needed to extract (2.0)
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8); // Compression method
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // Extra field length

    localParts.push(localHeader, nameBuf, payload);

    // Central directory header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // Central directory signature
    centralHeader.writeUInt16LE((3 << 8) | 20, 4); // Version made by (Unix, 2.0)
    centralHeader.writeUInt16LE(20, 6); // Version needed to extract
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 filename flag
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // Extra length
    centralHeader.writeUInt16LE(0, 32); // Comment length
    centralHeader.writeUInt16LE(0, 34); // Disk number start
    centralHeader.writeUInt16LE(0, 36); // Internal file attributes
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38); // External Unix mode 0644
    centralHeader.writeUInt32LE(offset, 42); // Relative offset of local header

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // End of central directory signature
  eocd.writeUInt16LE(0, 4); // Number of this disk
  eocd.writeUInt16LE(0, 6); // Start disk
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // Comment length

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function collectFiles(relDir, out) {
  const absDir = path.join(ROOT, relDir);
  if (!fs.existsSync(absDir)) {
    throw new Error(`Required directory missing: ${relDir}`);
  }
  const entries = fs.readdirSync(absDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (IGNORED_BASENAMES.has(entry.name)) {
      continue;
    }
    const relPath = `${relDir}/${entry.name}`.replace(/\\/g, "/");
    if (entry.isDirectory()) {
      collectFiles(relPath, out);
    } else if (entry.isFile() && !EXCLUDED_FILES.has(relPath)) {
      out.push(relPath);
    }
  }
}

function main() {
  const manifestPath = path.join(ROOT, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const version = String(manifest.version || "").trim();
  if (!version) {
    throw new Error("manifest.json is missing a valid version field.");
  }

  const relPaths = ["manifest.json", "services/types.js", "services/interfaces.js"];
  collectFiles("assets/icons", relPaths);
  collectFiles("extension", relPaths);
  collectFiles("ui", relPaths);

  const uniquePaths = [...new Set(relPaths)].sort((a, b) => a.localeCompare(b));

  // Verify every required production file is included.
  const includedSet = new Set(uniquePaths);
  for (const required of REQUIRED_ENTRIES) {
    if (!includedSet.has(required)) {
      throw new Error(`Extension bundle is missing required production file: ${required}`);
    }
  }

  // Assert zero forbidden files entered the production archive.
  for (const relPath of uniquePaths) {
    for (const pattern of FORBIDDEN_PATTERNS) {
      if (pattern.test(relPath)) {
        throw new Error(`Forbidden file matched extension bundle: ${relPath}`);
      }
    }
  }

  const records = uniquePaths.map((relPath) => {
    const absPath = path.join(ROOT, relPath);
    const stat = fs.statSync(absPath);
    return {
      name: relPath,
      data: fs.readFileSync(absPath),
      mtime: stat.mtime,
    };
  });

  const zipBuffer = buildZip(records);
  const distDir = path.join(ROOT, "dist");
  fs.mkdirSync(distDir, { recursive: true });
  const outName = `darklens-extension-v${version}.zip`;
  const outPath = path.join(distDir, outName);
  fs.writeFileSync(outPath, zipBuffer);

  const rawBytes = records.reduce((sum, rec) => sum + rec.data.length, 0);
  console.log(
    `Packed ${records.length} production files -> dist/${outName} (${zipBuffer.length.toLocaleString("en-US")} bytes compressed, ${rawBytes.toLocaleString("en-US")} bytes raw)`,
  );
  console.log("Verified: 0 forbidden dev/mock/backend/test files included.");
}

main();
