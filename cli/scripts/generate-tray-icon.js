// Generator for electron/icon.png (idle) and electron/icon-listening.png (shown
// while JARVIS is actively listening for a command) — simple cyan glyphs matching
// the JARVIS arc-reactor color scheme, since there was no existing app icon to
// reuse. Pure Node (zlib only), no image library needed.
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

const SIZE = 32;
const CENTER = SIZE / 2;
const RADIUS = SIZE / 2 - 2;
const RING_COLOR = [0, 229, 255, 255]; // #00e5ff
const CORE_COLOR = [10, 20, 24, 255]; // dark core, like the arc reactor idle center
const LISTENING_COLOR = [255, 153, 0, 255]; // warm amber — distinct "active" state

function ringIconPixel(x, y, coreColor) {
    const dx = x - CENTER + 0.5;
    const dy = y - CENTER + 0.5;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist > RADIUS) return [0, 0, 0, 0];
    if (dist > RADIUS - 4) return RING_COLOR;
    if (dist > RADIUS - 6) return [0, 0, 0, 0];
    return coreColor;
}

function filledIconPixel(x, y, color) {
    const dx = x - CENTER + 0.5;
    const dy = y - CENTER + 0.5;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist > RADIUS) return [0, 0, 0, 0];
    return color;
}

function crc32(buf) {
    let table = crc32.table;
    if (!table) {
        table = crc32.table = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
            table[n] = c >>> 0;
        }
    }
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function buildPng(pixelFn) {
    const rowBytes = SIZE * 4;
    const raw = Buffer.alloc((rowBytes + 1) * SIZE);
    for (let y = 0; y < SIZE; y++) {
        const rowStart = y * (rowBytes + 1);
        raw[rowStart] = 0; // filter type: none
        for (let x = 0; x < SIZE; x++) {
            const [r, g, b, a] = pixelFn(x, y);
            const px = rowStart + 1 + x * 4;
            raw[px] = r; raw[px + 1] = g; raw[px + 2] = b; raw[px + 3] = a;
        }
    }
    const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const ihdrData = Buffer.alloc(13);
    ihdrData.writeUInt32BE(SIZE, 0);
    ihdrData.writeUInt32BE(SIZE, 4);
    ihdrData[8] = 8; // bit depth
    ihdrData[9] = 6; // color type RGBA
    const idatData = zlib.deflateSync(raw);
    return Buffer.concat([
        signature,
        chunk('IHDR', ihdrData),
        chunk('IDAT', idatData),
        chunk('IEND', Buffer.alloc(0))
    ]);
}

const outDir = path.join(__dirname, '..', 'electron');
if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

const idlePng = buildPng((x, y) => ringIconPixel(x, y, CORE_COLOR));
fs.writeFileSync(path.join(outDir, 'icon.png'), idlePng);
console.log('Wrote', path.join(outDir, 'icon.png'));

const listeningPng = buildPng((x, y) => filledIconPixel(x, y, LISTENING_COLOR));
fs.writeFileSync(path.join(outDir, 'icon-listening.png'), listeningPng);
console.log('Wrote', path.join(outDir, 'icon-listening.png'));
