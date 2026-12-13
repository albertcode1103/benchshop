import pytest

from backend.account_errors import AccountError
from backend.account_validation import PHONE_RE, normalize_phone, phone_national
from backend.auth_routes import countries


def test_country_list_has_localized_regions_and_preserves_existing_entries():
    zh = {item["code"]: item for item in countries("zh")["items"]}
    en = {item["code"]: item for item in countries("en")["items"]}
    assert list(zh) == list(en)
    assert len(zh) == 245
    assert list(zh)[:3] == ["CN", "US", "CA"]
    assert all(len(code) == 2 and code.isascii() and code.isupper() for code in zh)
    assert all(item["name"] == item["name_zh"] and item["name_en"] == en[code]["name"] for code, item in zh.items())
    assert (zh["CN"]["minimum_length"], zh["CN"]["maximum_length"]) == (10, 11)
    assert (zh["HK"]["name"], en["HK"]["name"], zh["HK"]["calling_code"]) == ("中国香港特别行政区", "Hong Kong SAR China", "+852")
    assert {code: zh[code]["calling_code"] for code in ("MO", "TW", "EG", "PH", "PK", "JM", "FK")} == {
        "MO": "+853", "TW": "+886", "EG": "+20", "PH": "+63", "PK": "+92", "JM": "+1", "FK": "+500",
    }


@pytest.mark.parametrize(("country", "number", "e164"), [
    ("CN", "1590000000", "+861590000000"),
    ("HK", "2345 6789", "+85223456789"),
    ("JM", "8765550100", "+18765550100"),
    ("FK", "21234", "+50021234"),
    ("AT", "1234", "+431234"),
])
def test_country_codes_normalize_and_round_trip(country, number, e164):
    assert normalize_phone(country, number) == e164
    assert PHONE_RE.fullmatch(e164)
    assert phone_national(country, e164) == number.replace(" ", "")


@pytest.mark.parametrize(("country", "number"), [("ZZ", "12345678"), ("HK", "1234567"), ("FK", "123456"), ("HK", "１２３４５６７８")])
def test_unknown_region_and_invalid_national_number_are_rejected(country, number):
    with pytest.raises(AccountError):
        normalize_phone(country, number)
