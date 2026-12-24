// Draws the battle-report card onto a canvas.
// Approach notes: https://github.com/orangespacegeek/HH-Map-Campaign-Interface/blob/main/docs/calth-frontend.md

const PAPER = "#f3ead7";
const INK = "#1c140f";
const RED = "#7a1a1a";
const RULE = "#1c140f";

export async function loadReportFonts() {
  if (!document.fonts?.load) throw new Error("This browser cannot load the report fonts.");
  await Promise.all([
    document.fonts.load('700 40px Cinzel'),
    document.fonts.load('500 26px "EB Garamond"'),
  ]);
  await document.fonts.ready;
  const cinzel = document.fonts.check("700 40px Cinzel");
  const garamond = document.fonts.check('500 26px "EB Garamond"');
  if (!cinzel || !garamond) {
    throw new Error("The report fonts have not finished loading. Wait a moment and try the image again.");
  }
}

export function drawReportCard(card, pictures = []) {
  const width = 1000;
  const padX = 72;
  const maxWidth = width - padX * 2;
  const blocks = blocksFor(card);
  const probe = document.createElement("canvas").getContext("2d");
  let height = 96;
  for (const block of blocks) {
    probe.font = block.font;
    block.lines = wrapText(probe, block.text, maxWidth);
    height += block.lines.length * block.leading + block.after;
  }
  const photoRows = pictures.length ? Math.ceil(Math.min(pictures.length, 4) / 2) : 0;
  if (photoRows) height += 48 + photoRows * 300;
  height += 56;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = RULE;
  ctx.lineWidth = 6;
  ctx.strokeRect(22, 22, width - 44, height - 44);
  ctx.strokeStyle = RED;
  ctx.lineWidth = 2;
  ctx.strokeRect(34, 34, width - 68, height - 68);

  let y = 88;
  for (const block of blocks) {
    ctx.font = block.font;
    ctx.fillStyle = block.color;
    ctx.textAlign = block.align;
    ctx.textBaseline = "alphabetic";
    if (block.tracking) ctx.letterSpacing = block.tracking;
    else ctx.letterSpacing = "0px";
    const x = block.align === "center" ? width / 2 : padX;
    for (const line of block.lines) {
      ctx.fillText(line, x, y);
      y += block.leading;
    }
    y += block.after;
  }
  ctx.letterSpacing = "0px";
  if (pictures.length) y = drawPictures(ctx, pictures.slice(0, 4), padX, y, maxWidth);
  return canvas;
}

function drawPictures(ctx, pictures, padX, y, maxWidth) {
  ctx.textAlign = "left";
  ctx.fillStyle = RED;
  ctx.font = "700 15px Cinzel, Georgia, serif";
  ctx.letterSpacing = "3px";
  ctx.fillText("PHOTOGRAPHS", padX, y);
  ctx.letterSpacing = "0px";
  y += 16;
  const gap = 16;
  const cellW = (maxWidth - gap) / 2;
  const cellH = 220;
  pictures.forEach((picture, index) => {
    const col = index % 2;
    const row = Math.floor(index / 2);
    const x = padX + col * (cellW + gap);
    const top = y + row * 300;
    ctx.fillStyle = "#e7dcc6";
    ctx.fillRect(x, top, cellW, cellH);
    if (picture.image && picture.image.width) coverDraw(ctx, picture.image, x, top, cellW, cellH);
    ctx.fillStyle = INK;
    ctx.font = '500 22px "EB Garamond", Georgia, serif';
    const caption = picture.caption?.trim() || "(no caption)";
    ctx.fillText(caption.length > 48 ? `${caption.slice(0, 45)}…` : caption, x, top + cellH + 28);
  });
  return y + Math.ceil(pictures.length / 2) * 300;
}

function coverDraw(ctx, image, x, y, width, height) {
  const scale = Math.max(width / image.width, height / image.height);
  const sw = width / scale;
  const sh = height / scale;
  const sx = (image.width - sw) / 2;
  const sy = (image.height - sh) / 2;
  ctx.drawImage(image, sx, sy, sw, sh, x, y, width, height);
}

function blocksFor(card) {
  const cinzel = (weight, size) => `${weight} ${size}px Cinzel, Georgia, serif`;
  const body = '500 28px "EB Garamond", Georgia, serif';
  const blocks = [
    { text: card.kicker.toUpperCase(), font: cinzel(500, 20), color: RED, leading: 28, after: 8, align: "center", tracking: "6px" },
    { text: card.series, font: body, color: INK, leading: 36, after: 18, align: "center", tracking: "0px" },
    { text: card.heading, font: cinzel(700, 36), color: RED, leading: 46, after: 16, align: "center", tracking: "0px" },
  ];
  for (const line of card.lines) {
    blocks.push({ text: line.label.toUpperCase(), font: cinzel(700, 15), color: RED, leading: 24, after: 4, align: "left", tracking: "3px" });
    blocks.push({ text: line.text, font: body, color: INK, leading: 36, after: 16, align: "left", tracking: "0px" });
  }
  return blocks;
}

function wrapText(ctx, text, maxWidth) {
  const lines = [];
  for (const paragraph of String(text).split("\n")) {
    if (!paragraph) {
      lines.push("");
      continue;
    }
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      const pieces = breakToken(ctx, word, maxWidth);
      for (const piece of pieces) {
        const trial = line ? `${line} ${piece}` : piece;
        if (line && ctx.measureText(trial).width > maxWidth) {
          lines.push(line);
          line = piece;
        } else line = trial;
      }
    }
    if (line) lines.push(line);
  }
  return lines.length ? lines : [""];
}

function breakToken(ctx, token, maxWidth) {
  if (ctx.measureText(token).width <= maxWidth) return [token];
  const pieces = [];
  let chunk = "";
  for (const char of token) {
    const trial = chunk + char;
    if (chunk && ctx.measureText(trial).width > maxWidth) {
      pieces.push(chunk);
      chunk = char;
    } else chunk = trial;
  }
  if (chunk) pieces.push(chunk);
  return pieces;
}
