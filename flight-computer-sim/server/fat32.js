// Creates and reads the FAT32 filesystem on the virtual SD card.
// The reader works on the same image file the emulated card writes to.
import fs from 'node:fs';

const SECTOR = 512;
const PARTITION_START = 8192;            // 4 MiB alignment, as SD cards ship
const RESERVED = 32;
const SECTORS_PER_CLUSTER = 64;          // 32 KiB clusters, usual for 32 GB cards

/** Writes an empty FAT32 card. The file is sparse: 32 GB takes a few MB on disk at most. */
export function formatCard(file, bytes = 32_010_928_128) {
  const total = Math.floor(bytes / SECTOR / 1024) * 1024;
  const size = total - PARTITION_START;
  const fatSectors = Math.ceil(((size - RESERVED) / SECTORS_PER_CLUSTER + 2) * 4 / SECTOR);
  const clusters = Math.floor((size - RESERVED - 2 * fatSectors) / SECTORS_PER_CLUSTER);

  const mbr = Buffer.alloc(SECTOR);
  mbr.set([0x00, 0xfe, 0xff, 0xff, 0x0c, 0xfe, 0xff, 0xff], 446);   // one FAT32 LBA partition
  mbr.writeUInt32LE(PARTITION_START, 454);
  mbr.writeUInt32LE(size, 458);
  mbr.writeUInt16LE(0xaa55, 510);

  const boot = Buffer.alloc(SECTOR);
  boot.set([0xeb, 0x58, 0x90], 0);
  boot.write('MSDOS5.0', 3, 'latin1');
  boot.writeUInt16LE(SECTOR, 11);
  boot.writeUInt8(SECTORS_PER_CLUSTER, 13);
  boot.writeUInt16LE(RESERVED, 14);
  boot.writeUInt8(2, 16);
  boot.writeUInt8(0xf8, 21);
  boot.writeUInt16LE(63, 24);
  boot.writeUInt16LE(255, 26);
  boot.writeUInt32LE(PARTITION_START, 28);
  boot.writeUInt32LE(size, 32);
  boot.writeUInt32LE(fatSectors, 36);
  boot.writeUInt32LE(2, 44);              // root directory cluster
  boot.writeUInt16LE(1, 48);              // FSInfo sector
  boot.writeUInt16LE(6, 50);              // backup boot sector
  boot.writeUInt8(0x80, 64);
  boot.writeUInt8(0x29, 66);
  boot.writeUInt32LE(0x46434c31, 67);
  boot.write('FLIGHTLOG  FAT32   ', 71, 'latin1');
  boot.writeUInt16LE(0xaa55, 510);

  const info = Buffer.alloc(SECTOR);
  info.writeUInt32LE(0x41615252, 0);
  info.writeUInt32LE(0x61417272, 484);
  info.writeUInt32LE(clusters - 1, 488);
  info.writeUInt32LE(3, 492);
  info.writeUInt32LE(0xaa550000, 508);

  const fat = Buffer.alloc(SECTOR);
  fat.writeUInt32LE(0x0ffffff8, 0);
  fat.writeUInt32LE(0x0fffffff, 4);
  fat.writeUInt32LE(0x0fffffff, 8);

  const root = Buffer.alloc(SECTOR);
  root.write('FLIGHTLOG  ', 0, 'latin1');
  root.writeUInt8(0x08, 11);              // volume label
  root.writeUInt16LE(((2026 - 1980) << 9) | (1 << 5) | 1, 24);

  // Truncating to zero first drops every old block, so a reformat is really empty.
  const fd = fs.openSync(file, 'w');
  try {
    fs.ftruncateSync(fd, total * SECTOR);
    const put = (data, sector) => fs.writeSync(fd, data, 0, SECTOR, sector * SECTOR);
    put(mbr, 0);
    for (const base of [0, 6]) { put(boot, PARTITION_START + base); put(info, PARTITION_START + base + 1); }
    put(fat, PARTITION_START + RESERVED);
    put(fat, PARTITION_START + RESERVED + fatSectors);
    put(root, PARTITION_START + RESERVED + 2 * fatSectors);
  } finally {
    fs.closeSync(fd);
  }
}

function open(file) {
  const fd = fs.openSync(file, 'r');
  const read = (sector, count = 1) => {
    const b = Buffer.alloc(count * SECTOR);
    fs.readSync(fd, b, 0, b.length, sector * SECTOR);
    return b;
  };
  try {
    const mbr = read(0);
    if (mbr.readUInt16LE(510) !== 0xaa55) throw new Error('The card has no partition table');
    const start = mbr.readUInt32LE(454);
    const b = read(start);
    if (b.readUInt16LE(510) !== 0xaa55 || b.readUInt16LE(11) !== SECTOR || b.readUInt16LE(22) !== 0) throw new Error('The card has no FAT32 filesystem');
    const perCluster = b.readUInt8(13);
    const fat = start + b.readUInt16LE(14);
    const data = fat + b.readUInt8(16) * b.readUInt32LE(36);
    const fatCache = new Map();
    const next = (cluster) => {
      const sector = fat + Math.floor(cluster / 128);
      if (!fatCache.has(sector)) fatCache.set(sector, read(sector));
      return fatCache.get(sector).readUInt32LE((cluster % 128) * 4) & 0x0fffffff;
    };
    const chain = (first) => {
      const list = [];
      const seen = new Set();
      for (let c = first; c >= 2 && c < 0x0ffffff8; c = next(c)) {
        if (seen.has(c)) throw new Error('The filesystem has a circular file chain');
        seen.add(c);
        list.push(c);
      }
      return list;
    };
    const cluster = (c) => read(data + (c - 2) * perCluster, perCluster);
    return { fd, root: b.readUInt32LE(44), chain, cluster };
  } catch (e) {
    fs.closeSync(fd);
    throw e;
  }
}

function entries(card) {
  const list = [];
  for (const c of card.chain(card.root)) {
    const d = card.cluster(c);
    for (let o = 0; o < d.length; o += 32) {
      if (d[o] === 0) return list;
      const attributes = d[o + 11];
      if (d[o] === 0xe5 || attributes & 0x18) continue;       // deleted, label, long name or folder
      const text = (a, n) => d.toString('latin1', o + a, o + a + n).trimEnd();
      const extension = text(8, 3);
      list.push({
        name: text(0, 8) + (extension ? `.${extension}` : ''),
        size: d.readUInt32LE(o + 28),
        first: (d.readUInt16LE(o + 20) << 16) | d.readUInt16LE(o + 26),
      });
    }
  }
  return list;
}

/** Files in the root folder: [{ name, size }]. */
export function listFiles(file) {
  const card = open(file);
  try { return entries(card).map(({ name, size }) => ({ name, size })); } finally { fs.closeSync(card.fd); }
}

/** Contents of one file in the root folder, or null if it does not exist. */
export function readFile(file, name) {
  const card = open(file);
  try {
    const e = entries(card).find((x) => x.name === name.toUpperCase());
    if (!e) return null;
    return Buffer.concat(e.size ? card.chain(e.first).map(card.cluster) : []).subarray(0, e.size);
  } finally { fs.closeSync(card.fd); }
}
