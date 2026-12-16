// services/imageProcess.js
// 사이트에 올릴 이미지를 줄여 webp로 바꾼다. (원본은 Supabase에 따로 보관)
const sharp = require('sharp');

const SITE_MAX_WIDTH = Number(process.env.SITE_IMAGE_MAX_WIDTH || 1600);
const SITE_WEBP_QUALITY = Number(process.env.SITE_IMAGE_QUALITY || 80);

async function toSiteWebp(buffer) {
  const out = await sharp(buffer)
    .rotate() // 휴대폰 사진 방향 바로잡기
    .resize({ width: SITE_MAX_WIDTH, withoutEnlargement: true })
    .webp({ quality: SITE_WEBP_QUALITY })
    .toBuffer({ resolveWithObject: true });
  return { buffer: out.data, width: out.info.width, height: out.info.height };
}

// 네이버·스레드용 (5단계에서 쓴다)
async function toJpeg(buffer, maxWidth = 1600) {
  return sharp(buffer).rotate().resize({ width: maxWidth, withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
}

module.exports = { toSiteWebp, toJpeg };
