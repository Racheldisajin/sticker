const LINE_PRODUCT_REGEX =
  /(?:store\.line\.me\/stickershop\/(?:product|showcase\/top|author)|line\.me\/S\/sticker|stickershop\.line-scdn\.net\/stickershop\/v1\/product)\/(\d{3,12})/i;

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const rawUrl = typeof req.query?.url === 'string' ? req.query.url.trim() : '';
  if (!rawUrl) {
    return res.status(400).json({ error: 'Parameter url wajib diisi.' });
  }

  const direct = rawUrl.match(LINE_PRODUCT_REGEX);
  if (direct) {
    return res.status(200).json({ productId: direct[1] });
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.startsWith('http') ? rawUrl : `https://${rawUrl}`);
  } catch {
    return res.status(400).json({ error: 'Format link LINE tidak valid.' });
  }

  if (!/(?:^|\.)line\.me$|^(?:www\.)?lin\.ee$/i.test(parsed.hostname)) {
    return res.status(400).json({ error: 'Hanya mendukung link resmi LINE (store.line.me / line.me / lin.ee).' });
  }

  try {
    const response = await fetch(parsed.toString(), {
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; StikerWA/1.0)',
      },
    });
    const finalMatch = response.url.match(LINE_PRODUCT_REGEX);
    if (finalMatch) {
      return res.status(200).json({ productId: finalMatch[1] });
    }
    const html = await response.text();
    const htmlMatch = html.match(/stickershop\/(?:product|v1\/product)\/(\d{3,12})/i);
    if (htmlMatch) {
      return res.status(200).json({ productId: htmlMatch[1] });
    }
    return res.status(404).json({ error: 'ID paket stiker LINE tidak ditemukan pada tautan ini.' });
  } catch (err) {
    return res.status(502).json({
      error: err instanceof Error ? err.message : 'Gagal membaca tautan LINE.',
    });
  }
}
