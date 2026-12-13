/* Display-only derivatives. Saved catalog paths and PDF originals never change. */
(function () {
  const widths = [160, 480, 960, 1600];
  const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function describe(source, slot = 480) {
    source = String(source || '');
    const result = {src: source, srcset: '', sizes: `(max-width: ${slot}px) 100vw, ${slot}px`};
    let url;
    try { url = new URL(source, window.location.href); } catch (_) { return result; }
    if (url.origin !== window.location.origin || !/^https?:$/.test(url.protocol)) return result;
    const wanted = Math.min(slot, window.innerWidth || slot) * Math.min(window.devicePixelRatio || 1, 3);
    const width = widths.find(value => value >= wanted) || 1600;
    if (/^\/api\/v1\/media\/[a-f0-9]{32}\.(png|jpg|webp)$/.test(url.pathname)) {
      // Unknown source dimensions: a bounded density-aware URL avoids false w descriptors.
      url.searchParams.set('width', String(width)); url.searchParams.set('iv', '2');
      result.src = url.pathname + url.search;
      return result;
    }
    let key; try { key = decodeURIComponent(url.pathname); } catch (_) { return result; }
    const variants = window.BenchShopStaticImages?.[key];
    if (!variants?.length) return result;
    const unique = [...new Map(variants.map(item => [item.width, item])).values()].sort((a,b) => a.width-b.width);
    result.src = (unique.find(item => item.width >= wanted) || unique.at(-1)).url;
    result.srcset = unique.map(item => `${item.url} ${item.width}w`).join(', ');
    return result;
  }
  function attributes(source, slot = 480) {
    const image = describe(source, slot);
    return `src="${escape(image.src)}" data-image-original="${escape(source)}" decoding="async"` +
      (image.srcset ? ` srcset="${escape(image.srcset)}" sizes="${escape(image.sizes)}"` : '');
  }
  function set(image, source, slot = 480) {
    const value = describe(source, slot);
    image.removeAttribute('data-image-fallback');
    image.setAttribute('data-image-original', source);
    image.setAttribute('decoding', 'async');
    if (value.srcset) {
      image.setAttribute('sizes', value.sizes); image.setAttribute('srcset', value.srcset);
    } else { image.removeAttribute('srcset'); image.removeAttribute('sizes'); }
    image.setAttribute('src', value.src);
  }
  document.addEventListener('error', event => {
    const image = event.target;
    if (image.tagName !== 'IMG') return;
    const original = image.getAttribute('data-image-original');
    if (original && !image.hasAttribute('data-image-fallback')) {
      image.setAttribute('data-image-fallback', 'true');
      const triedVariant = image.hasAttribute('srcset') || image.getAttribute('src') !== original;
      image.removeAttribute('srcset');
      if (triedVariant) {
        image.src = original;
        return;
      }
    }
    const placeholder = image.dataset.imagePlaceholder;
    if (placeholder && image.getAttribute('src') !== placeholder) image.src = placeholder;
    if (image.hasAttribute('data-mark-image-missing')) image.parentElement?.classList.add('missing');
  }, true);
  window.BenchShopImages = {describe, attributes, set};
})();
