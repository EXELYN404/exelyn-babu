"use strict";

const crypto = require("crypto");
const fs = require("fs");

function hashText(text) {
  return crypto.createHash("sha256").update(String(text || ""), "utf8").digest("hex");
}

function hashFile(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function merkleRoot(entries) {
  const rows = (Array.isArray(entries) ? entries : [])
    .map((entry) => `${String(entry.rel || entry.path || "")}\0${String(entry.hash || "")}`)
    .sort();
  let level = rows.map((row) => hashText(row));
  if (!level.length) return hashText("");
  while (level.length > 1) {
    const next = [];
    for (let index = 0; index < level.length; index += 2) {
      next.push(hashText(`${level[index]}${level[index + 1] || level[index]}`));
    }
    level = next;
  }
  return level[0];
}

module.exports = { hashText, hashFile, merkleRoot };
