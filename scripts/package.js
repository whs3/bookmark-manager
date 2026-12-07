// Zip extension/ into bookmark-manager.zip, with manifest.json at the top level.
// Writes the zip format directly so it needs no `zip` command or npm packages.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib'; // crc32 needs Node 22.2+

const ext = fileURLToPath(new URL('../extension/', import.meta.url));
const out = fileURLToPath(new URL('../bookmark-manager.zip', import.meta.url));

// Paths relative to extension/, always with forward slashes, skipping dotfiles.
function listFiles(prefix = '') {
  return readdirSync(join(ext, prefix), { withFileTypes: true })
    .filter((e) => !e.name.startsWith('.'))
    .flatMap((e) => (e.isDirectory() ? listFiles(`${prefix}${e.name}/`) : [prefix + e.name]))
    .sort();
}

const DOS_DATE = 0x21; // 1980-01-01: a fixed date, so the same files give the same zip
const UTF8_NAMES = 0x800;
const DEFLATE = 8;

const files = listFiles();
const body = [];
const directory = [];
let offset = 0;

for (const file of files) {
  const name = Buffer.from(file);
  const data = readFileSync(join(ext, file));
  const packed = deflateRawSync(data, { level: 9 });

  // The fields shared by the local header and the central directory entry.
  const common = Buffer.alloc(26);
  common.writeUInt16LE(20, 0); // zip version needed
  common.writeUInt16LE(UTF8_NAMES, 2);
  common.writeUInt16LE(DEFLATE, 4);
  common.writeUInt16LE(0, 6); // time
  common.writeUInt16LE(DOS_DATE, 8);
  common.writeUInt32LE(crc32(data), 10);
  common.writeUInt32LE(packed.length, 14);
  common.writeUInt32LE(data.length, 18);
  common.writeUInt16LE(name.length, 22);

  body.push(Buffer.from('PK\x03\x04'), common, name, packed);

  const tail = Buffer.alloc(14); // comment length, disk and attributes stay 0
  tail.writeUInt32LE(offset, 10);
  directory.push(Buffer.from('PK\x01\x02'), Buffer.from([20, 0]), common, tail, name);

  offset += 30 + name.length + packed.length;
}

const central = Buffer.concat(directory);
const end = Buffer.alloc(22);
end.write('PK\x05\x06', 'latin1');
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(central.length, 12);
end.writeUInt32LE(offset, 16);

writeFileSync(out, Buffer.concat([...body, central, end]));
console.log(`bookmark-manager.zip: ${files.length} files`);
