"""Image derivative and illustrated-PDF safeguards reconstructed from current code."""
from io import BytesIO
import json

from PIL import Image
from pypdf import PdfReader
import pytest

from backend import image_variants, pdf_service


def test_variants_preserve_original_alpha_and_aspect_ratio(tmp_path):
    source = tmp_path / "source.png"
    Image.new("RGBA", (320, 160), (255, 0, 0, 80)).save(source)
    original = source.read_bytes()
    metadata = image_variants.generate_variants(source)
    assert source.read_bytes() == original
    assert [(row["width"], row["height"]) for row in metadata["variants"]] == [(160, 80), (320, 160), (320, 160), (320, 160)]
    for width in image_variants.WIDTHS:
        path = image_variants.variant_path(source, width)
        with Image.open(path) as variant:
            assert variant.mode == "RGBA"
    assert image_variants.generate_variants(source) == metadata
    Image.new("RGB", (64, 32), "blue").save(source)
    changed = image_variants.generate_variants(source)
    assert changed["sha256"] != metadata["sha256"]
    assert changed["sha256"] in image_variants.variant_path(source, 160).name


@pytest.mark.parametrize("metadata", [{}, {"version": "v1", "sha256": "a" * 64}, {"version": "v2", "sha256": "../../secret"}])
def test_invalid_variant_index_falls_back_without_path_traversal(tmp_path, metadata):
    source = tmp_path / "source.png"
    directory = tmp_path / ".variants"
    directory.mkdir()
    (directory / "source.png.json").write_text(json.dumps(metadata))
    assert image_variants.variant_path(source, 160) is None
    with pytest.raises(ValueError, match="Unsupported image width"):
        image_variants.variant_path(source, 123)


def test_animated_images_keep_original_and_publish_no_index(tmp_path):
    source = tmp_path / "animated.gif"
    Image.new("RGB", (20, 20), "red").save(source, save_all=True, append_images=[Image.new("RGB", (20, 20), "blue")], duration=100, loop=0)
    original = source.read_bytes()
    with pytest.raises(ValueError, match="Animated"):
        image_variants.generate_variants(source)
    assert source.read_bytes() == original and not (tmp_path / ".variants/animated.gif.json").exists()


@pytest.mark.parametrize("reference", ["https://example.invalid/p.png", "//example.invalid/p.png", "file:///p.png",
    "tb/../../outside.png", "tb/%2e%2e/%2e%2e/outside.png", "tb\\outside.png", "tb/p.png?x=1",
    "/api/v1/media/../../outside.png"])
def test_pdf_image_rejects_external_and_escaping_references(tmp_path, monkeypatch, reference):
    web = tmp_path / "web"
    (web / "tb").mkdir(parents=True)
    Image.new("RGB", (20, 20), "red").save(tmp_path / "outside.png")
    Image.new("RGB", (20, 20), "blue").save(web / "tb/p.png")
    monkeypatch.setattr(pdf_service, "WEB_ROOT", web)
    monkeypatch.setattr(pdf_service, "UPLOAD_DIR", tmp_path / "uploads")
    assert pdf_service._pdf_image_content(reference, {}) is None


@pytest.mark.parametrize("layout,expected_images", [("text", 1), ("illustrated", 2)])
def test_quote_pdf_embeds_local_image_only_in_illustrated_layout(tmp_path, monkeypatch, layout, expected_images):
    web = tmp_path / "web"
    (web / "tb").mkdir(parents=True)
    Image.new("RGB", (500, 250), "red").save(web / "tb/product.png")
    monkeypatch.setattr(pdf_service, "WEB_ROOT", web)
    # LOGO_PATH retains the real bundled logo; all item images are synthetic.
    quote = {"id": "test", "quote_number": "BTQ-20261026-0001", "title": "Illustrated test", "language": "en", "currency": "CNY",
             "items": [{"kind": "tool", "name": "Tool", "quantity": 2, "price": 10, "image_path": "tb/product.png"}], "total_price": 20}
    reader = PdfReader(BytesIO(pdf_service.quote_pdf(quote, layout=layout)))
    images = list(reader.pages[0].images)
    assert len(images) == expected_images
    assert "20.00" in reader.pages[0].extract_text()
    cache = {}
    image = pdf_service._pdf_image_content("tb/product.png", cache)
    assert image[1:] == (256, 128)
    assert pdf_service._pdf_image_content("tb/product.png", cache) is image
