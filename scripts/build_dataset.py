#!/usr/bin/env python3
"""Build the canonical Tobruk pharmacies dataset from curated sources.

Inputs
------
scripts/sources/google_tobruk_candidates.json
    Candidate pharmacies harvested from Google Maps in Tobruk on 2026-12-23.
scripts/sources/facebook_directory_pages.json
    Facebook-mirrored directory pages (salons10.com) kept for provenance.

Outputs
-------
data/pharmacies.json   canonical catalogue consumed by the app
data/pharmacies.csv    UTF-8 (BOM) spreadsheet-friendly export
data/pharmacies.xlsx   formatted Arabic RTL workbook (openpyxl)
SOURCES.md             sourcing, exclusions, and merge notes

The script is deterministic: running it again produces the same IDs and order.
Visitor ratings and suggestions are NOT stored here; they live in Supabase at runtime.
"""

from __future__ import annotations

import csv
import hashlib
import json
import re
import unicodedata
from collections import Counter
from pathlib import Path
from urllib.parse import quote

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.worksheet.table import Table, TableStyleInfo

ROOT = Path(__file__).resolve().parents[1]
SOURCES_DIR = ROOT / "scripts" / "sources"
DATA_DIR = ROOT / "data"
VERIFIED_ON = "2026-12-25"
CITY_QUERY = "طبرق، ليبيا"
AR_MONTHS = [
    "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
    "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر",
]

RAW = json.loads((SOURCES_DIR / "google_tobruk_candidates.json").read_text(encoding="utf-8"))
DIR_PAGES = json.loads((SOURCES_DIR / "facebook_directory_pages.json").read_text(encoding="utf-8"))
FB_PAGES = json.loads((SOURCES_DIR / "facebook_pharmacy_pages.json").read_text(encoding="utf-8"))
FB_ENRICH: dict[str, dict] = FB_PAGES.get("enrich", {})
FB_NEW_RECORDS: list[dict] = FB_PAGES.get("new_records", [])
FB_NEW_UPDATES: dict[str, dict] = FB_PAGES.get("new_record_updates", {})
FB_UNARCHIVE: set[str] = set(FB_PAGES.get("unarchive", []))

# ---------------------------------------------------------------------------
# Exclusions, merges, and curated enrichment
# ---------------------------------------------------------------------------

EXCLUDED = {
    9: "مركز طبرق للخدمات البيطرية: خدمات بيطرية وليست صيدلية بشرية",
    37: "سجل باسم عام «صيدلية» بلا عنوان أو هاتف أو صفحة تسمح بالتحقق",
    49: "سجل بلا بيانات عند إحداثيات «صيدلية بيروت» نفسها، مع وجود سجل آخر لـ«صيدلية الجمهورية» في موقع مختلف",
    51: "سجل باسم «طبرق» بلا بيانات عند إحداثيات مكررة",
    59: "صيدلية الوتين: تاجر جملة للأدوية وليست صيدلية تجزئة",
    63: "شركة أسيل للأدوية: شركة وليست صيدلية تجزئة",
    73: "صيدليه اكسفورد: خارج نطاق طبرق (درنة)",
    76: "صيدلية غرناطة: صيدلية بيطرية",
    101: "صيدلية غرناطة للخدمات البيطرية: صيدلية بيطرية",
    109: "صيدلية الإخاء: خارج نطاق مدينة طبرق",
    113: "بوزيد للخدمات البيطرية: خدمات بيطرية",
    120: "شركة دار الأطباء لاستيراد الأدوية: شركة استيراد",
    139: "مركز الريف للخدمات البيطرية: مركز بيطري",
    146: "سجل باسم عام «صيدلية» بلا أي بيانات تعريفية",
    155: "شركة روبانا 2: أدوية بيطرية ومعدات زراعية",
    157: "محلات عيت ارحيم صيدلية برقة: شركة إدارة عقارات وليست صيدلية",
    161: "شركة الشموخ الليبية: شركة استيراد أدوية ومستلزمات",
    162: "كلية الصيدلة: جهة تعليمية",
    163: "كلية الصيدلية: جهة تعليمية",
    164: "صيدلية عمر بن الخطاب: خارج نطاق طبرق (البيضاء)",
    165: "صيدلية الجزيرة الزاوية: خارج نطاق طبرق (الزاوية)",
    166: "صيدلية الزاوية المركزية: خارج نطاق طبرق (الزاوية)",
    167: "صيدلية زاوية الدهماني: خارج نطاق طبرق (طرابلس)",
}

# Duplicate Google Maps listings folded into a surviving record (index -> target).
MERGED = {
    104: (66, "سجل Google Maps مكرر بالاسم نفسه والهاتف نفسه (0913847293) وبإحداثيات مختلفة قليلًا"),
}

# Source tuples: (key, type, label, url)
FB = "facebook_page"
FBD = "facebook_directory"
BIZ = "business_directory"
FB_POST = "https://www.facebook.com/permalink.php?story_fbid=pfbid0232JuY7RrXU5gZwQnxuA55beNYmnkZUD8EJyrMHjS8m7DUvhvLj3qszESmrbNFAyDl&id=61581946897673"


def dir_url(pid: str) -> str:
    return DIR_PAGES[pid]["url"]


def fb_url(handle: str) -> str:
    return "https://www.facebook.com/" + handle.strip("/")


# Enrichment keyed by the zero-based index in the raw candidate file.
# ``sources`` are added beside the base Google Maps source, ``phones`` are
# (number, source_key) tuples, and every listed phone must cite a source here.
ENRICH: dict[int, dict] = {
    0: {"name": "صيدلية الحياة", "address": "مركز طبرق الطبي، المدخل الغربي، طبرق"},
    1: {"address": "شارع المصطبة، طبرق"},
    3: {"name": "صيدلية باب السلام"},
    4: {
        "name": "صيدلية النهضة",
        "facebook": "https://www.facebook.com/NahdaPharmacy.Ly",
        "address": "حي التسليح، مقابل محطة شل، طبرق",
        "sources": [("fbd", FBD, "دليل فيسبوك (salons10.com)", dir_url("983725294825774"))],
        "notes": "صفحة فيسبوك تذكر الهاتف 0926648000 وخدمة التوصيل.",
    },
    5: {
        "name": "صيدلية الأطباء",
        "address": "حي الحرية، طبرق",
        "sources": [("fbd", FBD, "دليل فيسبوك (salons10.com)", dir_url("109696965238606"))],
    },
    6: {
        "name": "صيدلية الأفضل",
        "facebook": "https://www.facebook.com/share/1L3oxvG2pP/",
        "address": "طبرق",
    },
    7: {
        "name": "صيدلية الجميع",
        "facebook": fb_url("2424126464328401"),
        "address": "حي المختار، مقابل مدخل سوق العرب، طبرق",
        "sources": [("fb", FB, "صفحة فيسبوك", fb_url("2424126464328401"))],
        "notes": "الهاتف منشور على صفحة الصيدلية وفي دليل فيسبوك، ومطابق لبيانات Google Maps.",
    },
    8: {"name": "صيدلية أفريقيا", "address": "طبرق"},
    10: {"name": "صيدلية الإخاء", "address": "طبرق"},
    11: {"address": "حي الخليج، طبرق"},
    12: {"name": "صيدلية إكليل الجبل", "address": "أمام شركة الجبل، طبرق"},
    13: {"name": "صيدلية عمر بن الخطاب", "address": "طبرق"},
    14: {"name": "صيدلية كيان", "address": "طبرق"},
    15: {"name": "صيدلية التحكم", "facebook": "https://www.facebook.com/share/1XLqngGHDh/", "address": "شارع النصر، طبرق"},
    16: {
        "name": "صيدلية المهدي، فرع السنينات",
        "address": "السنينات، طبرق",
        "phones": [("0924444926", "fbd")],
        "sources": [
            ("fbd", FBD, "دليل فيسبوك (salons10.com) ومنشور صفحة صيدليات المهدي", dir_url("105961321001165")),
            ("fb", FB, "صفحة صيدليات المهدي", fb_url("105961321001165")),
        ],
        "notes": "رقم الفرع الثاني (السنينات) حسب منشور الصيدليات على فيسبوك؛ السجل بلا هاتف في Google Maps.",
    },
    17: {"address": "طبرق"},
    18: {"name": "صيدلية دبي", "address": "مقابل معهد النفط، بداية طريق 2000، طبرق"},
    19: {
        "name": "صيدلية الطارق",
        "facebook": fb_url("115936648137246"),
        "address": "طريق أمساعد، مقابل صالة الملكة، طبرق",
        "sources": [
            ("fbd", FBD, "دليل فيسبوك (salons10.com)", dir_url("115936648137246")),
            ("fb", FB, "صفحة فيسبوك", fb_url("115936648137246")),
        ],
    },
    20: {
        "name": "صيدلية أفريقيا 2، الفرع الثاني",
        "facebook": "https://www.facebook.com/AfricaPharmacy2",
        "address": "شعبية الجيش، جوار مسجد السنينات، طبرق",
        "phones": [("0915426733", "fb")],
        "drop_raw_phone": True,
        "sources": [("fb", "facebook_page", "صفحة فيسبوك", "https://www.facebook.com/AfricaPharmacy2")],
        "notes": "رقم 0915426733 هو المعروض على صفحة الصيدلية؛ سجل Google Maps كان يحمل 0913560673.",
    },
    21: {
        "name": "صيدلية دار الشفاء",
        "facebook": fb_url("100105715130852"),
        "address": "شارع عمر المختار، طبرق",
        "phones": [("0921479917", "fb")],
        "sources": [("fb", "facebook_page", "صفحة فيسبوك", fb_url("100105715130852"))],
        "notes": "رقم 0921479917 منشور على الصفحة الرسمية باسم «صيدلية دار الشفاء الحديثة».",
    },
    22: {
        "name": "صيدلية الحرمين",
        "aliases": ["صيدليتي"],
        "facebook": fb_url("ALHARMIN.PHARMACY"),
        "address": "حي الشعبية، مقابل مدرسة أم المؤمنين، طبرق",
        "sources": [("fbd", FBD, "دليل فيسبوك (salons10.com) باسم «صيدليتي»", dir_url("223234014876541"))],
        "notes": "دليل فيسبوك باسم «صيدليتي» في العنوان نفسه، ورقمه 0925803938 مطابق لرقم Google، وصفحته تشير إلى ALHARMIN.PHARMACY.",
    },
    23: {
        "name": "صيدلية صحتي",
        "aliases": ["Sehaty Pharmacy"],
        "facebook": fb_url("sehaty2012"),
        "address": "شارع السنينات، طبرق",
        "phones": [("0925518609", "fbd")],
        "sources": [("fbd", FBD, "دليل فيسبوك وصفحة صحتي (salons10.com)", dir_url("1015501815159375"))],
        "notes": "رقم 0925518609 منشور على صفحة الصيدلية؛ ورقم 0925776041 من Google Maps.",
    },
    24: {"name": "صيدلية آيات الشفاء", "address": "طبرق"},
    25: {"address": "الطريق الدائري، طبرق"},
    26: {"address": "الحدائق، طبرق"},
    27: {
        "name": "صيدلية قورينا",
        "aliases": ["Quorina Pharmacy"],
        "address": "حي التسليح، طبرق",
        "sources": [("fbd", FBD, "دليل فيسبوك (salons10.com)", dir_url("661567417047374"))],
    },
    28: {
        "name": "صيدلية أكسفورد",
        "facebook": fb_url("oxford006"),
        "address": "مقابل محطة شل عز الدين، طبرق",
    },
    29: {"name": "صيدلية دار الشفاء", "address": "طبرق"},
    30: {"name": "صيدلية باب المدينة", "address": "طبرق"},
    31: {"address": "باب درنة، مقابل سلتي ماركت، طبرق"},
    32: {
        "name": "صيدلية فينيسيا",
        "facebook": "https://www.facebook.com/profile.php?id=61581495846856",
        "address": "مفترق خليل مصطفى، طبرق",
        "phones": [("0935926069", "fb")],
        "drop_raw_phone": True,
        "sources": [("fb", "facebook_page", "صفحة فيسبوك", "https://www.facebook.com/profile.php?id=61581495846856")],
        "notes": "الرقم 0935926069 والعنوان من الصفحة الرسمية «صيدلية فينيسيا / طبرق»؛ سجل Google Maps كان يحمل 0927771735.",
    },
    33: {"name": "صيدلية العاصمة", "address": "شارع النصر، طبرق"},
    34: {"name": "صيدلية إشبيليا 2", "address": "طبرق"},
    35: {
        "name": "صيدلية الشفاء",
        "aliases": ["Alshefa Pharmacy"],
        "facebook": "https://www.facebook.com/alshifa.pharmacy.ly/",
        "address": "الحامية، بجوار مركز الشفاء الطبي، طبرق",
        "area": "الحامية",
        "phones": [("0915851823", "fb")],
        "sources": [("fb", "facebook_page", "صفحة فيسبوك", "https://www.facebook.com/alshifa.pharmacy.ly/")],
        "notes": "الرقم 0915851823 والعنوان من صفحة «صيدلية الشفاء» الرسمية.",
    },
    36: {
        "name": "صيدلية الشريف",
        "facebook": fb_url("112702255238469"),
        "address": "حي المختار، مقر شركة الجبل سابقًا، طبرق",
        "sources": [
            ("fbd", FBD, "دليل فيسبوك (salons10.com)", dir_url("112702255238469")),
            ("fb", FB, "صفحة فيسبوك", fb_url("112702255238469")),
        ],
    },
    38: {"name": "صيدلية دار الدواء", "address": "حي القدس، طبرق"},
    39: {"name": "صيدلية الجمهورية", "address": "طبرق"},
    40: {
        "name": "صيدلية الأجيال",
        "facebook": "https://www.facebook.com/profile.php?id=100076449647037",
        "address": "حي الحرية، خلف مركز طبرق الطبي، طبرق",
        "area": "حي الحرية",
        "phones": [("0920615029", "fb")],
        "drop_raw_phone": True,
        "sources": [("fb", "facebook_page", "صفحة فيسبوك", "https://www.facebook.com/profile.php?id=100076449647037")],
        "notes": "رقم 0920615029 والعنوان من صفحة «صيدلية الأجيال طبرق»؛ سجل Google Maps كان يحمل 0922633089 وعنوان شارع عمر المختار.",
    },
    41: {"name": "صيدلية الأمة", "aliases": ["ALOMA Pharmacy"], "address": "الطريق الدائري، طبرق"},
    42: {"name": "صيدلية الصحابة", "address": "طبرق"},
    43: {"name": "صيدلية دار الشفاء 2", "address": "شارع الشهيد عبد الفتاح يونس، طبرق"},
    44: {"name": "صيدلية أنوار الخليج", "address": "حي الخليج، مقابل مول إشبيليا، طبرق"},
    45: {"name": "صيدلية آية", "address": "طبرق"},
    46: {"name": "صيدلية البلسم", "aliases": ["Albalsam Pharmacy"], "address": "حي النصر، طبرق"},
    47: {"name": "صيدلية البيلسان", "address": "الشارع الرئيسي، طبرق"},
    48: {
        "name": "صيدلية وعيادة النجاة",
        "facebook": fb_url("102507809233453"),
        "address": "طبرق",
        "phones": [("0916012202", "fb")],
        "drop_google_site": True,
        "sources": [("fb", "facebook_page", "صفحة فيسبوك", fb_url("102507809233453"))],
        "notes": "رقم 0916012202 منشور على الصفحة إلى جانب الرقم 0946012202.",
    },
    52: {
        "name": "صيدلية الألاء",
        "facebook": fb_url("184720084716200"),
        "address": "شعبية الجيش، طبرق",
        "phones": [("0919662631", "fb")],
        "sources": [
            ("fb", FB, "صفحة فيسبوك", fb_url("184720084716200")),
            ("fbd", FBD, "دليل فيسبوك (businesses10.com)", "https://www.businesses10.com/LY/Tobruk/184720084716200/"),
        ],
        "notes": "رقم 0919662631 منشور على الصفحة كرقم واتساب؛ ورقم 0922354073 من Google Maps.",
    },
    53: {"name": "صيدلية الناجي المبارك", "address": "طبرق"},
    54: {"name": "صيدلية دار الدواء", "address": "حي القدس، طبرق"},
    55: {"name": "صيدلية باب درنة", "address": "طبرق"},
    56: {"name": "Durban Pharmacy", "address": "شارع عمر المختار، طبرق"},
    57: {"name": "صيدلية طيبة", "address": "طبرق"},
    58: {"name": "صيدلية المروة", "address": "طبرق"},
    60: {"name": "صيدلية باب السلام 2", "address": "طبرق"},
    61: {
        "name": "صيدلية أوميقا",
        "aliases": ["Omega Pharmacy"],
        "facebook": fb_url("156955890841057"),
        "address": "حي النصر، شارع الشهيد عبدالفتاح يونس، بجوار مسجد أم القرى، طبرق",
        "phones": [("0927771066", "fbd")],
        "sources": [
            ("fbd", FBD, "دليل فيسبوك (salons10.com)", dir_url("156955890841057")),
            ("fb", FB, "صفحة فيسبوك", fb_url("156955890841057")),
        ],
    },
    62: {"name": "صيدلية فاطمة الزهراء", "address": "طبرق"},
    64: {"name": "صيدلية التوفيق", "address": "طبرق"},
    65: {"name": "صيدلية أوركيدا", "aliases": ["Orcida Pharmacy"], "address": "طبرق"},
    66: {
        "name": "صيدلية ريمان",
        "address": "مدخل حي الزهور، طبرق",
        "notes": "دُمج مع سجل Google Maps المكرر «صيدلية ريمان» (تصنيف طبيب) لتطابق الاسم والهاتف.",
    },
    67: {"name": "صيدلية أبان", "address": "طبرق"},
    68: {
        "name": "صيدلية إشبيليا",
        "facebook": fb_url("106789952072485"),
        "address": "مقابل جزيرة المظاليم (جزيرة الزهور)، بجوار مجمع الخيرات الغذائي، طبرق",
        "phones": [("0927821427", "fbd")],
        "sources": [
            ("fbd", FBD, "دليل فيسبوك (salons10.com)", dir_url("106789952072485")),
            ("fb", FB, "صفحة فيسبوك", fb_url("106789952072485")),
        ],
        "notes": "المنشور يذكر فرعين: الرقم 0927821427 للفرع الرئيسي و0923914356 لفرع رابعة؛ رُبط الرقم الثاني بسجل Google «إشبيليا 2».",
    },
    69: {"name": "صيدلية الملاك", "address": "طريق 2000، بجوار مخبز العبد، طبرق"},
    70: {"name": "صيدلية جدة", "address": "طبرق"},
    71: {"name": "صيدلية سليم", "aliases": ["Salim Pharmacy"], "address": "طريق المطار، طبرق"},
    72: {"name": "صيدلية الكوثر", "address": "طبرق"},
    74: {"name": "صيدلية الأوركيدة", "aliases": ["Orchedia Pharmacy"], "address": "حي الأندلس، طبرق"},
    75: {"name": "صيدلية الإسراء", "address": "القاعدة البحرية، طبرق"},
    77: {"name": "صيدلية يافا", "address": "الحدائق، طبرق"},
    78: {"name": "صيدلية الأنفال", "address": "طبرق"},
    79: {"name": "صيدلية طبيبك", "address": "طبرق"},
    80: {"name": "صيدلية الامتياز", "address": "طبرق"},
    81: {"name": "صيدلية النخبة", "address": "طبرق"},
    82: {
        "name": "صيدلية اليُسر",
        "aliases": ["صيدلية اليسر", "Alyoser Pharmacy"],
        "address": "حي الحدائق، طبرق",
        "phones": [("0923508634", "dir")],
        "sources": [("dir", BIZ, "دليل shops1000.com (محتوى صفحة فيسبوك)", "https://www.shops1000.com/LY/Tobruk/309857716279506/")],
        "notes": "الهاتف من الدليل المنشور؛ وللصيدلية فرعان في حي الحدائق وفق الدليل، والإحداثيات من Google Maps.",
    },
    83: {"name": "صيدلية الصحارى", "address": "طبرق"},
    84: {"name": "صيدلية الطبيب", "address": "طبرق"},
    85: {"name": "صيدلية الأمل", "address": "طبرق"},
    86: {
        "name": "صيدلية دوائكم",
        "aliases": ["Dwaekom Pharmacy"],
        "facebook": "https://www.facebook.com/Dawaikom/",
        "address": "حي الزهور، طبرق",
        "phones": [("0911771991", "fb")],
        "drop_raw_phone": True,
        "sources": [("fb", "facebook_page", "صفحة فيسبوك", "https://www.facebook.com/Dawaikom/")],
        "notes": "الرقم 0911771991 والعنوان من صفحة «صيدلية دوائكم»؛ سجل Google Maps كان يحمل 0919560482.",
    },
    87: {"name": "صيدلية أتلانتس", "address": "طبرق"},
    88: {"name": "صيدلية أكسجين O2", "address": "طبرق"},
    89: {"address": "حي الزهور، طبرق"},
    90: {"name": "صيدلية ذات الصوارى", "address": "المطار القديم، مقابل محطة شل، طبرق"},
    91: {"name": "صيدلية الياسمين", "address": "طبرق"},
    92: {
        "name": "صيدلية قباء",
        "address": "حي إشبيليا، شارع عبدالفتاح يونس، مقابل مسجد قباء، طبرق",
        "area": "حي إشبيليا",
        "phones": [("0920671497", "fbpost")],
        "sources": [("fbpost", "facebook_post", "منشور فيسبوك", FB_POST)],
        "notes": "الرقم والعنوان من منشور فيسبوك العام لصفحة صيدليات طبرق.",
    },
    93: {"name": "صيدلية المنارة", "address": "طبرق"},
    94: {"name": "صيدلية القوس", "address": "طبرق"},
    95: {"name": "صيدلية تبارك", "address": "طبرق"},
    96: {
        "name": "صيدلية الليبو",
        "aliases": ["Allebo Pharmacy"],
        "facebook": fb_url("429319603588156"),
        "address": "شارع محلات النيبو، بجوار قصاب محمود جواد، طبرق",
        "sources": [("fbd", FBD, "دليل فيسبوك (salons10.com)", dir_url("429319603588156"))],
        "notes": "الإحداثيات من Google Maps؛ دليل فيسبوك يذكر إحداثيات مختلفة قليلًا.",
    },
    97: {"name": "صيدلية علاجي", "address": "طبرق"},
    98: {"name": "صيدلية العافية للمستلزمات الطبية", "address": "طبرق"},
    99: {"name": "صيدلية سارة", "address": "طبرق"},
    100: {"name": "صيدلية زهرة الحدائق", "address": "شارع ميشو، طبرق"},
    102: {"name": "صيدلية آسيا", "address": "شارع مديرية الأمن، طبرق"},
    103: {"name": "صيدلية وادي الدينار", "address": "طبرق"},
    105: {"name": "صيدلية الثقة", "address": "طبرق"},
    106: {"name": "صيدلية الهرم", "address": "حي الحدائق، طبرق"},
    107: {"name": "صيدلية ليبيا الحرة", "address": "طبرق"},
    108: {"name": "صيدلية النصر", "address": "طبرق"},
    110: {"name": "صيدلية المودة 2", "address": "شارع فينيسيا، بجانب صيدلية المودة، طبرق"},
    111: {"name": "صيدلية الرحمة", "address": "عمارات الحرية، خلف مصرف التنمية، طبرق"},
    112: {"name": "صيدلية المختار", "address": "طبرق"},
    114: {"name": "صيدلية الصحة والجمال", "address": "طبرق"},
    115: {"name": "صيدلية إيمان", "address": "طبرق"},
    116: {"name": "صيدلية السراج", "address": "طبرق"},
    117: {"name": "صيدلية مسعود", "address": "طبرق"},
    118: {"name": "صيدلية جلفار", "address": "طبرق"},
    119: {"name": "صيدلية الخوارزمي", "address": "طبرق"},
    121: {"name": "صيدلية العماد", "address": "طبرق"},
    122: {"name": "صيدلية القدس", "address": "طبرق"},
    123: {
        "name": "صيدلية المهدي",
        "aliases": ["Almahdy Pharmacy", "الفرع الأول، طريق 2000"],
        "facebook": "https://www.facebook.com/share/1CQKybfAki/",
        "address": "طريق 2000، طبرق",
        "phones": [("0918387619", "fbd")],
        "sources": [
            ("fbd", FBD, "دليل فيسبوك (salons10.com) وصفحة صيدليات المهدي", dir_url("105961321001165")),
            ("fb", FB, "صفحة فيسبوك", fb_url("105961321001165")),
        ],
        "notes": "الفرع الأول وفق منشور الصفحة: 0924444925 و0918387619 (الهاتف الثاني من صفحة الصيدلية).",
    },
    124: {
        "name": "صيدلية المهدي المركزية",
        "aliases": ["الفرع الثالث، مجمع دربن"],
        "facebook": fb_url("417115934808114"),
        "address": "مجمع دربن، مقابل المركز الطبي، طبرق",
        "phones": [("0924444927", "fbd"), ("0917267510", "fbd")],
        "sources": [
            ("fbd", FBD, "دليل فيسبوك (salons10.com) وصفحة الصيدلية", dir_url("417115934808114")),
            ("fb", FB, "صفحة فيسبوك", fb_url("417115934808114")),
        ],
        "notes": "الرقمان منشوران على صفحة «صيدلية المهدى المركزية 3» للاستفسار وطلب التوصيل.",
    },
    125: {"name": "صيدلية الأحمدي", "address": "طبرق"},
    126: {"name": "صيدلية الصفاء", "address": "مقابل الجوازات، طبرق"},
    127: {"name": "صيدلية مودة", "address": "شارع عمر المختار، طبرق"},
    128: {
        "name": "صيدلية جواهر",
        "aliases": ["Jawahir Pharmacy", "Jawaher Pharmacy"],
        "facebook": fb_url("100492662934842"),
        "address": "مفوز رابعة، مقابل المحكمة، طبرق",
        "sources": [("fbd", FBD, "دليل فيسبوك (salons10.com)", dir_url("100492662934842"))],
    },
    129: {"name": "صيدلية العائلة الطبية", "address": "طبرق"},
    130: {"name": "صيدلية الميدان", "address": "الطريق الدائري، طبرق"},
    131: {"name": "صيدلية المتوسط", "address": "طبرق"},
    132: {"name": "شريان الحياة", "address": "طبرق"},
    133: {"name": "صيدلية البراء", "address": "طبرق"},
    134: {"name": "صيدلية الخير، الفرع الأول", "aliases": ["صيدلية الخير/الفرع1"], "address": "طبرق"},
    135: {"name": "صيدلية ركاز", "address": "طبرق"},
    136: {"name": "صيدلية ابن سينا", "address": "طبرق"},
    137: {"name": "صيدلية الحكمة خليفة أغريبيل", "address": "طبرق"},
    138: {
        "name": "فارمسي ون",
        "aliases": ["فارمسي وان"],
        "facebook": fb_url("106809532309816"),
        "address": "سوق العجاج، قبل مدرسة الضاحية، طبرق",
        "phones": [("0928482829", "fbd"), ("0922212216", "fbd")],
        "sources": [
            ("fbd", FBD, "دليل فيسبوك (salons10.com) وصفحة الصيدلية", dir_url("106809532309816")),
            ("fb", FB, "صفحة فيسبوك", fb_url("106809532309816")),
        ],
        "notes": "رقم 0928482829 في الدليل ومنشور الصفحة، ورقم 0922212216 للحجز والاستفسار في منشور آخر.",
    },
    140: {"name": "صيدلية فرح", "address": "طبرق"},
    141: {"name": "صيدلية بيان", "address": "طبرق"},
    142: {"name": "صيدلية الهلال الأحمر الليبي", "address": "طبرق"},
    143: {"name": "صيدلية النور", "address": "طبرق"},
    144: {"name": "الصيدلية الدولية", "address": "طبرق"},
    145: {
        "name": "صيدلية الشعلة",
        "facebook": "https://www.facebook.com/profile.php?id=61596217082123",
        "address": "مقابل مبنى المرافق، طبرق",
        "phones": [("0936252713", "fb")],
        "sources": [("fb", "facebook_page", "صفحة فيسبوك", "https://www.facebook.com/profile.php?id=61596217082123")],
        "notes": "الرقم 0936252713 والعنوان من صفحة «صيدلية الشعلة - طبرق» الرسمية.",
    },
    147: {
        "name": "صيدلية الشعبية",
        "address": "طبرق",
        "phones": [("0945469165", "fbpost")],
        "sources": [("fbpost", "facebook_post", "منشور فيسبوك", FB_POST)],
        "notes": "الرقم 0945469165 من منشور فيسبوك العام لصفحة صيدليات طبرق.",
    },
    148: {
        "name": "صيدلية دنيا الصحة",
        "aliases": ["Donia Alseha Pharmacy"],
        "facebook": fb_url("481890574998339"),
        "address": "حي الحرية، طريق الوادي يسارًا، بالقرب من مفترق مدرسة خليل مصطفى، طبرق",
        "sources": [("fbd", FBD, "دليل فيسبوك (salons10.com)", dir_url("481890574998339"))],
    },
    149: {"name": "صيدلية بوهديمه", "address": "طبرق"},
    150: {"name": "صيدلية الهلال الذهبي", "address": "طبرق"},
    151: {"name": "صيدلية الأندلس", "address": "طبرق"},
    152: {"name": "صيدلية زمزم", "address": "طبرق"},
    153: {"name": "صيدلية الميرال", "address": "طبرق"},
    154: {"name": "صيدلية بيروت", "address": "طبرق"},
    156: {"name": "صيدلية مصحة الصفوة", "address": "طبرق"},
    158: {"name": "صيدلية الأصيل", "address": "طبرق"},
    159: {"name": "صيدلية سيلار", "address": "طريق الزقم، بعد مفترق مدرسة المنارة، طبرق"},
    160: {"name": "صيدلية اليقين", "address": "بالقرب من مسجد فاطمة الزهراء، طبرق"},
}

# Records found only in the Facebook-mirrored trade directories.
NEW_RECORDS = [
    {
        "key": "shops1000-932104843493106",
        "name": "صيدلية الهلال",
        "address": "الشارع المقابل لمحطة الشيل، قبل نادي الصقور، طبرق",
        "area": "غير مذكور",
        "lat": None,
        "lng": None,
        "phones": [("0924943208", "dir")],
        "facebook": None,
        "sources": [
            ("dir", BIZ, "دليل shops1000.com (محتوى صفحة فيسبوك)", "https://www.shops1000.com/LY/Tobruk/932104843493106/"),
        ],
        "notes": "لم يظهر السجل في نتائج Google Maps؛ البيانات من دليل فيسبوك التجاري.",
    },
    {
        "key": "salons10-104360475787822",
        "name": "صيدلية عيادة د. أحمد حسين",
        "address": "مركز الشفاء الطبي، طبرق",
        "area": "غير مذكور",
        "lat": 32.085,
        "lng": 23.9681,
        "phones": [],
        "facebook": fb_url("104360475787822"),
        "sources": [
            ("fbd", FBD, "دليل فيسبوك (salons10.com)", dir_url("104360475787822")),
            ("fb", FB, "صفحة فيسبوك", fb_url("104360475787822")),
        ],
        "notes": "لا يتوفر رقم هاتف عام؛ الصفحة تذكر خدمة 24 ساعة والتواصل عبر فيسبوك.",
    },
    {
        "key": "salons10-370334516156692",
        "name": "صيدلية آبان 2",
        "address": "داخل مركز آبان، جنب الضمان الاجتماعي، طبرق",
        "area": "غير مذكور",
        "lat": None,
        "lng": None,
        "phones": [("0925041777", "fbd")],
        "facebook": fb_url("370334516156692"),
        "sources": [
            ("fbd", FBD, "دليل فيسبوك (salons10.com)", dir_url("370334516156692")),
            ("fb", FB, "صفحة فيسبوك", fb_url("370334516156692")),
        ],
        "notes": "رقم 0925041777 منشور على الصفحة كرقم واتساب للتوصيل.",
    },
    {
        "key": "salons10-785530111573752",
        "name": "صيدلية الشروق",
        "address": "مقابل معهد النفط وكلية الاقتصاد، طبرق",
        "area": "غير مذكور",
        "lat": None,
        "lng": None,
        "phones": [("0919005517", "fbd")],
        "facebook": fb_url("785530111573752"),
        "sources": [
            ("fbd", FBD, "دليل فيسبوك (salons10.com)", dir_url("785530111573752")),
            ("fb", FB, "صفحة فيسبوك", fb_url("785530111573752")),
        ],
        "notes": "رقم 0919005517 منشور على الصفحة للتواصل عبر واتساب؛ لم يُعتمد إحداثيات الدليل لعدم وضوح دقتها.",
    },
    {
        "key": "salons10-103430878929037",
        "name": "صيدلية مصحة عافية",
        "address": "شارع الموئدي، لمسجد فاطمة الزهراء، طبرق",
        "area": "غير مذكور",
        "lat": None,
        "lng": None,
        "phones": [("0921368436", "fb")],
        "facebook": fb_url("103430878929037"),
        "sources": [
            ("fbd", FBD, "دليل فيسبوك (salons10.com)", dir_url("103430878929037")),
            ("fb", FB, "صفحة فيسبوك", fb_url("103430878929037")),
        ],
        "notes": "رقم 0921368436 منشور على الصفحة الرسمية «صيدلية مصحة عافية». سجل منفصل عن «صيدلية مصحة الصفوة».",
    },
    {
        "key": "salons10-218148191375082",
        "name": "صيدلية عمر المختار البردي",
        "address": "البردي، طبرق",
        "area": "البردي",
        "lat": None,
        "lng": None,
        "phones": [("0911159591", "fb")],
        "facebook": fb_url("218148191375082"),
        "sources": [
            ("fbd", FBD, "دليل فيسبوك (salons10.com)", dir_url("218148191375082")),
            ("fb", FB, "صفحة فيسبوك", fb_url("218148191375082")),
        ],
        "notes": "رقم 0911159591 منشور على صفحة «صيدلية عمر المختار البردي».",
    },
    {
        "key": "salons10-107412384850008",
        "name": "صيدلية المهدي، فرع شارع فلسطين",
        "address": "شارع فلسطين، طبرق",
        "area": "غير مذكور",
        "lat": None,
        "lng": None,
        "phones": [("0928836888", "fbd")],
        "facebook": fb_url("107412384850008"),
        "sources": [
            ("fbd", FBD, "دليل فيسبوك (salons10.com)", dir_url("107412384850008")),
            ("fb", FB, "صفحة فيسبوك", fb_url("107412384850008")),
        ],
        "notes": "فرع إضافي لصيدليات المهدي لم يظهر في Google Maps؛ الهاتف من صفحة الدليل.",
    },
    {
        "key": "fbpost-61581946897673-alwateen",
        "name": "صيدلية الوتين",
        "address": "طبرق",
        "area": "غير مذكور",
        "lat": None,
        "lng": None,
        "phones": [("0940500089", "fbpost"), ("0914498130", "fbpost")],
        "facebook": None,
        "origin": "facebook_post",
        "sources": [
            ("fbpost", "facebook_post", "منشور فيسبوك", FB_POST),
        ],
        "notes": "سجل مستقل لصيدلية تجزئة من منشور فيسبوك العام. يختلف عن سجل Google Maps المستبعد باسم «صيدلية الوتين» المصنّف تاجر جملة (بلا عنوان أو هاتف).",
    },
]

# Pharmacies removed from the active guide after review: more than two years
# without observed social-media activity, or a page no longer available.
ARCHIVED = {
    56: {
        "reason": "مضى أكثر من سنتين دون نشاط موثّق على وسائل التواصل الاجتماعي؛ لم يُعثر على صفحة فيسبوك حديثة باسمها في طبرق.",
        "last_activity": None,
        "evidence": ["https://www.google.com/maps/place/?q=place_id:ChIJ2Zjmfb0cfhQR9xmwW1FGDDY"],
        "archived_on": "2026-12-23",
    },
    128: {
        "reason": "آخر نشاط ظاهر على صفحة فيسبوك بتاريخ 13 يوليو 2023، أي أكثر من سنتين دون نشاط.",
        "last_activity": "2023-07-13",
        "evidence": ["https://www.facebook.com/100492662934842"],
        "archived_on": "2026-12-23",
    },
    148: {
        "reason": "صفحة فيسبوك لم تعد متاحة ولم يظهر نشاط حديث خلال أكثر من سنتين، ولا يوجد رقم هاتف أو صفحة نشطة تعوّض ذلك.",
        "last_activity": None,
        "evidence": ["https://www.facebook.com/481890574998339"],
        "archived_on": "2026-12-23",
    },
}

# Non-pharmacy or unverifiable directory listings left out of the dataset.
DIRECTORY_EXCLUSIONS = [
    ("Roby Pharma", "متجر منتجات شعر وعناية بالبشرة وفق وصف الصفحة، وليس صيدلية واضحة", "https://www.salons10.com/LY/Tobruk/246282938562276/"),
]

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def strip_diacritics(text: str) -> str:
    return "".join(ch for ch in unicodedata.normalize("NFKD", text) if not unicodedata.combining(ch))


def sort_key(name: str) -> str:
    base = re.sub(r"^صيدلية\s+", "", name)
    base = re.sub(r"^(ال|الـ)", "", base)
    base = base.replace("أ", "ا").replace("إ", "ا").replace("آ", "ا").replace("ى", "ي").replace("ة", "ه")
    return strip_diacritics(base).strip()


def normalise_phone(raw: str) -> dict:
    digits = re.sub(r"\D", "", raw)
    if digits.startswith("218"):
        digits = "0" + digits[3:]
    if len(digits) != 10 or not digits.startswith("0"):
        raise ValueError(f"Unexpected phone format: {raw!r} -> {digits!r}")
    kind = "mobile" if re.match(r"^09[1-6]", digits) else "landline"
    return {
        "local": digits,
        "intl": "+218" + digits[1:],
        "kind": kind,
        "whatsapp": kind == "mobile",
    }


def display_phone(local: str) -> str:
    return local


AREA_RULES = [
    ("حي الزهور", r"الزهور"),
    ("حي القدس", r"القدس"),
    ("حي النصر", r"حي النصر"),
    ("حي الخليج", r"حي الخليج"),
    ("حي الحدائق", r"الحدائق"),
    ("حي الشعبية", r"الشعبية|شعبية الجيش"),
    ("حي المختار", r"حي المختار"),
    ("حي التسليح", r"التسليح"),
    ("حي الأندلس", r"الأندلس|الاندلس"),
    ("حي الحرية", r"الحرية|الحريه"),
    ("السنينات", r"السنينات"),
    ("باب درنة", r"باب درنة|باب درنه"),
    ("الطريق الدائري", r"الدائري"),
    ("طريق 2000", r"طريق\s*2000|طريق2000"),
    ("المطار القديم", r"المطار القديم"),
    ("القاعدة البحرية", r"القاعدة البحرية"),
    ("طريق المطار", r"طريق المطار"),
    ("طريق أمساعد", r"أمساعد|امساعد"),
    ("شارع عمر المختار", r"عمر المختار"),
    ("شارع النصر", r"شارع النصر"),
    ("المصطبة", r"المصطبه|المصطبة"),
    ("مجمع دربن", r"دربن"),
    ("سوق العجاج", r"العجاج"),
    ("البردي", r"البردي"),
    ("رابعة", r"رابعة"),
    ("الحدائق", r"^الحدائق$"),
]


def infer_area(address: str, preferred: str | None = None) -> str:
    if preferred:
        return preferred
    for label, pattern in AREA_RULES:
        if re.search(pattern, address):
            return label
    return "غير مذكور"


PLUS_CODE = re.compile(r"^[0-9A-Z]{4}\+[0-9A-Z]{2,3}\s*")


def clean_address(raw: str, names: list[str]) -> str:
    text = raw.replace("\u200f", " ").replace("\u200e", " ").replace(",", "،")
    text = re.sub(r"\s+", " ", text).strip(" ،")
    text = PLUS_CODE.sub("", text)
    parts = [p.strip(" ،") for p in text.split("،") if p.strip(" ،")]
    cleaned: list[str] = []
    norm_names = {re.sub(r"^صيدلية\s+", "", n).strip() for n in names}
    for part in parts:
        p = PLUS_CODE.sub("", part).strip()
        if not p:
            continue
        if p in names or p in norm_names:
            continue
        if re.fullmatch(r"Unnamed Road", p, re.I):
            continue
        # Drop segments that merely repeat the pharmacy name (Arabic or Latin).
        reduced = re.sub(r"^صيدلية\s+", "", p)
        if any(n and (n in reduced) and len(reduced) <= len(n) + 14 for n in norm_names):
            continue
        if re.search(r"(Pharmacy|pharmacy|Sehaty|Nahda)", p) and not re.search(r"[\u0600-\u06FF]", p):
            continue
        cleaned.append(p)
    out = "، ".join(dict.fromkeys(cleaned)).strip(" ،")
    if not out:
        return "طبرق"
    if "طبرق" not in out and re.search(r"طبرق", raw):
        out += "، طبرق"
    return out


def record_id(key: str) -> str:
    return "ph-" + hashlib.sha1(key.encode("utf-8")).hexdigest()[:8]


def make_source(key: str, stype: str, label: str, url: str) -> dict:
    return {"id": key, "type": stype, "label": label, "url": url, "retrieved": VERIFIED_ON}


def add_phone(phones: list[dict], raw: str, source_id: str) -> None:
    info = normalise_phone(raw)
    for existing in phones:
        if existing["local"] == info["local"]:
            if source_id not in existing["source_ids"]:
                existing["source_ids"].append(source_id)
            return
    phones.append({**info, "source_ids": [source_id]})


def merge_enrich(base: dict, add: dict) -> dict:
    """Merge a Facebook-review entry over the curated ENRICH entry without drops."""
    if not add:
        return base
    merged = dict(base)
    for field in ("name", "address", "area", "facebook", "website"):
        if add.get(field):
            merged[field] = add[field]
    aliases = list(base.get("aliases", []))
    for alias in add.get("aliases", []):
        if alias not in aliases:
            aliases.append(alias)
    if aliases:
        merged["aliases"] = aliases
    sources = list(base.get("sources", []))
    for src in add.get("sources", []):
        tup = (src["key"], src["type"], src["label"], src["url"])
        if any(s[0] == src["key"] for s in sources):
            sources = [tup if s[0] == src["key"] else s for s in sources]
        else:
            sources.append(tup)
    if sources:
        merged["sources"] = sources
    phones = list(base.get("phones", [])) + [tuple(p) for p in add.get("phones", [])]
    if phones:
        merged["phones"] = phones
    notes = base.get("notes", "")
    if add.get("notes"):
        notes = add["notes"]
    if add.get("notes_append"):
        notes = f"{notes} {add['notes_append']}".strip() if notes else add["notes_append"]
    if notes:
        merged["notes"] = notes
    if add.get("drop_raw_phone"):
        merged["drop_raw_phone"] = True
    if add.get("drop_google_site"):
        merged["drop_google_site"] = True
    return merged


def apply_new_record_update(item: dict) -> dict:
    update = FB_NEW_UPDATES.get(item["key"])
    if not update:
        return item
    merged = dict(item)
    for field in ("name", "address", "area", "facebook", "website", "origin"):
        if update.get(field):
            merged[field] = update[field]
    aliases = list(item.get("aliases", []))
    for alias in update.get("aliases", []):
        if alias not in aliases:
            aliases.append(alias)
    if aliases:
        merged["aliases"] = aliases
    sources = list(item.get("sources", []))
    for src in update.get("sources", []):
        tup = (src["key"], src["type"], src["label"], src["url"])
        if any(s[0] == src["key"] for s in sources):
            sources = [tup if s[0] == src["key"] else s for s in sources]
        else:
            sources.append(tup)
    merged["sources"] = sources
    phones = list(item.get("phones", [])) + [tuple(p) for p in update.get("phones", [])]
    if phones:
        merged["phones"] = phones
    notes = item.get("notes", "")
    if update.get("notes"):
        notes = update["notes"]
    if update.get("notes_append"):
        notes = f"{notes} {update['notes_append']}".strip() if notes else update["notes_append"]
    if notes:
        merged["notes"] = notes
    return merged


def maps_url(lat: float | None, lng: float | None, name: str, address: str) -> str:
    if lat is not None and lng is not None and address and address != "طبرق":
        return f"https://www.google.com/maps/search/?api=1&query={lat},{lng}"
    return "https://www.google.com/maps/search/?api=1&query=" + quote(f"{name} {address}")


def directions_url(lat: float | None, lng: float | None, name: str, address: str) -> str:
    if lat is not None and lng is not None:
        return f"https://www.google.com/maps/dir/?api=1&destination={lat},{lng}"
    return "https://www.google.com/maps/dir/?api=1&destination=" + quote(f"{name} {address}".strip())


def arabic_date(iso: str) -> str:
    year, month, day = iso.split("-")
    return f"{int(day)} {AR_MONTHS[int(month) - 1]} {year}"


def sync_static_html(meta: dict) -> None:
    """Keep counts, verification dates, and any data-* text in static HTML in sync with the build."""
    verified = meta["verified_on"]
    labeled = arabic_date(verified)
    meta_pattern = re.compile(
        r'(<[a-zA-Z][^>]*\bdata-(?:hub-)?meta="([a-zA-Z_]+)"[^>]*>)([^<]*)(</[a-zA-Z]+>)'
    )
    date_pattern = re.compile(r'<time\b[^>]*\bdata-verified-date\b[^>]*>[^<]*</time>')

    def replace_meta(match: re.Match) -> str:
        open_tag, key, _old, close = match.groups()
        value = meta.get(key)
        if value is None or isinstance(value, (dict, list)):
            return match.group(0)
        return f"{open_tag}{value}{close}"

    def replace_date(match: re.Match) -> str:
        tag = match.group(0)
        tag = re.sub(r'datetime="[^"]*"', f'datetime="{verified}"', tag)
        if not re.search(r'\bdatetime="', tag):
            tag = re.sub(r'^<time\b', f'<time datetime="{verified}"', tag)
        return re.sub(r'>[^<]*</time>', f'>{labeled}</time>', tag)

    for rel in ("public/index.html", "public/pharmacies/index.html"):
        path = ROOT / rel
        html = path.read_text(encoding="utf-8")
        updated, meta_count = meta_pattern.subn(replace_meta, html)
        updated, date_count = date_pattern.subn(replace_date, updated)
        if meta_count == 0 or date_count == 0:
            raise ValueError(
                f"Static placeholders missing in {rel}: data-meta={meta_count}, data-verified-date={date_count}"
            )
        path.write_text(updated, encoding="utf-8")


# ---------------------------------------------------------------------------
# Build records from Google Maps candidates
# ---------------------------------------------------------------------------


def build_raw_record(index: int) -> dict:
    raw = RAW[index]
    record_key = record_id(raw["id"])
    extra = merge_enrich(ENRICH.get(index, {}), FB_ENRICH.get(record_key, {}))
    name = extra.get("name") or re.sub(r"\s+", " ", raw["name"].replace("\u200f", "").replace("\u200e", "")).strip()
    name = name.replace("صيدليه", "صيدلية")
    name = re.sub(r"^صيدليةال", "صيدلية ال", name)
    aliases = extra.get("aliases", [])

    sources = [make_source("google", "google_maps", "Google Maps", f"https://www.google.com/maps/place/?q=place_id:{raw['id']}")]
    for key, stype, label, url in extra.get("sources", []):
        sources.append(make_source(key, stype, label, url))
    source_ids = {s["id"] for s in sources}

    phones: list[dict] = []
    if raw.get("phone") and not extra.get("drop_raw_phone"):
        add_phone(phones, raw["phone"], "google")
    for number, source_key in extra.get("phones", []):
        if source_key not in source_ids:
            raise ValueError(f"Phone source {source_key!r} missing for index {index}")
        add_phone(phones, number, source_key)

    facebook = extra.get("facebook")
    website = None
    site = raw.get("site") or ""
    if "facebook.com" in site and not extra.get("drop_google_site"):
        if not facebook:
            facebook = site.split("?")[0] if "/share/" in site else site
    elif site and "facebook.com" not in site:
        website = site

    address = extra.get("address") or clean_address(raw.get("addr", ""), [name, *aliases])
    area = infer_area(address, extra.get("area"))

    google_rating = raw.get("rating")
    google_reviews = raw.get("reviews")
    return {
        "id": record_id(raw["id"]),
        "name": name,
        "aliases": aliases,
        "area": area,
        "address": address,
        "lat": round(raw["lat"], 6) if raw.get("lat") is not None else None,
        "lng": round(raw["lng"], 6) if raw.get("lng") is not None else None,
        "phones": phones,
        "facebook": facebook,
        "website": website,
        "maps_url": maps_url(raw.get("lat"), raw.get("lng"), name, address),
        "google_place_id": raw["id"],
        "google_rating": google_rating,
        "google_reviews": google_reviews,
        "sources": sources,
        "notes": extra.get("notes", ""),
        "origin": "google_maps",
    }


def build_new_record(item: dict) -> dict:
    sources = [make_source(k, t, l, u) for k, t, l, u in item["sources"]]
    source_ids = {s["id"] for s in sources}
    phones: list[dict] = []
    for number, source_key in item.get("phones", []):
        if source_key not in source_ids:
            raise ValueError(f"Phone source {source_key!r} missing for {item['key']}")
        add_phone(phones, number, source_key)
    address = item["address"]
    return {
        "id": record_id(item["key"]),
        "name": item["name"],
        "aliases": item.get("aliases", []),
        "area": infer_area(address, item.get("area")),
        "address": address,
        "lat": item.get("lat"),
        "lng": item.get("lng"),
        "phones": phones,
        "facebook": item.get("facebook"),
        "website": None,
        "maps_url": maps_url(item.get("lat"), item.get("lng"), item["name"], address),
        "google_place_id": None,
        "google_rating": None,
        "google_reviews": None,
        "sources": sources,
        "notes": item.get("notes", ""),
        "origin": item.get("origin", "directory"),
    }


def build() -> dict:
    records: list[dict] = []
    archived_records: list[dict] = []
    merged_notes: dict[int, list[str]] = {}
    for idx, (target, note) in MERGED.items():
        merged_notes.setdefault(target, []).append(note)

    if set(EXCLUDED) & set(MERGED):
        raise ValueError("Index listed as both excluded and merged")
    if set(ARCHIVED) & (set(EXCLUDED) | set(MERGED)):
        raise ValueError("Index listed as both archived and excluded/merged")
    archived_ids = {record_id(RAW[i]["id"]) for i in ARCHIVED}
    unknown_unarchive = FB_UNARCHIVE - archived_ids
    if unknown_unarchive:
        raise ValueError(f"Unarchive IDs not found in ARCHIVED: {sorted(unknown_unarchive)}")

    for index in range(len(RAW)):
        if index in EXCLUDED or index in MERGED:
            continue
        if index in ARCHIVED and record_id(RAW[index]["id"]) not in FB_UNARCHIVE:
            record = build_raw_record(index)
            record["archived"] = True
            record["archive"] = ARCHIVED[index]
            archived_records.append(record)
            continue
        record = build_raw_record(index)
        for note in merged_notes.get(index, []):
            record["notes"] = (record["notes"] + " " + note).strip()
        records.append(record)

    for item in NEW_RECORDS:
        records.append(build_new_record(apply_new_record_update(item)))
    for item in FB_NEW_RECORDS:
        prepared = dict(item)
        prepared["sources"] = [(s["key"], s["type"], s["label"], s["url"]) for s in item["sources"]]
        records.append(build_new_record(prepared))

    ids = [r["id"] for r in records]
    if len(ids) != len(set(ids)):
        raise ValueError("Duplicate record IDs generated")

    # Keep insertion order for stable IDs, but sort the catalogue for display.
    records.sort(key=lambda r: sort_key(r["name"]))
    archived_records.sort(key=lambda r: sort_key(r["name"]))

    for record in records + archived_records:
        record["verified_on"] = max((s["retrieved"] for s in record["sources"]), default=VERIFIED_ON)
        record["directions_url"] = directions_url(
            record.get("lat"), record.get("lng"), record["name"], record.get("address", "")
        )

    by_area = Counter(r["area"] for r in records)
    sources_counter = Counter()
    for r in records:
        for s in r["sources"]:
            sources_counter[s["type"]] += 1

    meta = {
        "title": "دليل صيدليات طبرق",
        "city": "طبرق، ليبيا",
        "verified_on": VERIFIED_ON,
        "generated_by": "azzubair.ly",
        "count": len(records),
        "archived_count": len(archived_records),
        "with_phone": sum(1 for r in records if r["phones"]),
        "with_mobile": sum(1 for r in records if any(p["kind"] == "mobile" for p in r["phones"])),
        "with_whatsapp": sum(1 for r in records if any(p["whatsapp"] for p in r["phones"])),
        "with_facebook": sum(1 for r in records if r["facebook"]),
        "with_google_rating": sum(1 for r in records if r["google_rating"] is not None),
        "directory_only": sum(1 for r in records if r["origin"] == "directory"),
        "facebook_page_only": sum(1 for r in records if r["origin"] == "facebook_page"),
        "from_facebook_posts": sum(1 for r in records if r["origin"] == "facebook_post"),
        "areas": dict(sorted(by_area.items(), key=lambda kv: (-kv[1], kv[0]))),
        "source_mentions": dict(sources_counter),
        "methodology": {
            "discovery": "بحث Google Maps بعبارات عربية وإنجليزية عن الصيدليات داخل نطاق طبرق، ثم تدقيق النتائج يدويًا لاستبعاد المراكز البيطرية وشركات الاستيراد والكليات والمواقع خارج المدينة، وبحث في صفحات فيسبوك العامة عن صيدليات طبرق في 25 ديسمبر 2026 لاستكمال البيانات وإضافة الصفحات الموثقة.",
            "enrichment": "مقارنة مع صفحات فيسبوك الرسمية وصفحات فيسبوك المرآة في salons10.com وbusinesses10.com وshops1000.com لاستخراج أرقام الهواتف والعناوين وروابط الصفحات الرسمية. وفي 25 ديسمبر 2026 روجعت صفحات فيسبوك العامة التي ظهرت في بحث فيسبوك لصيدليات طبرق، وأُضيفت بياناتها إلى السجلات المطابقة فقط مع إبقاء أرقام Google Maps عند اختلافها وبيان المصدر في الملاحظات.",
            "ratings": "تقييمات الزوار محسوبة من أربعة معايير رقمية فقط (1 إلى 5) وتُحفظ في قاعدة بيانات المشروع؛ لا نصوص أو تعليقات.",
            "caveats": "الأرقام والعناوين كما ظهرت في المصادر بتاريخ التحقق؛ قد تتغير. لم تُدرج أرقام مشتقة من معرّفات الصفحات أو أرقام حجز غير مؤكدة. روابط واتساب تُفتح للأرقام الجوالة وتتوقف فعاليتها على تسجيل الرقم في واتساب. بعض الصفحات تحمل الاسم نفسه أو عناوين متقاربة دون ما يحسم اتحادها أو تفريقها، فأُبقيت السجلات منفصلة مع بيان الالتباس، وبعض السجلات المضافة من فيسبوك فقط لا تعرض رقم هاتف أو عنوانًا أدق من «طبرق».",
            "archiving": "تُستبعد من القائمة النشطة الصيدليات التي مضى على آخر نشاط موثق لها على وسائل التواصل الاجتماعي أكثر من سنتين، أو التي لم تعد صفحاتها متاحة، وتُحفظ في ملف الأرشيف مع سبب الأرشفة وتاريخه. يُعاد السجل إلى القائمة النشطة إذا عُثر على صفحة حديثة موثقة تطابقه.",
        },
    }
    meta["excluded_candidates"] = len(EXCLUDED)
    meta["merged_duplicates"] = len(MERGED)
    archived_dataset = {
        "meta": {
            "title": "الأرشيف: دليل صيدليات طبرق",
            "city": "طبرق، ليبيا",
            "verified_on": VERIFIED_ON,
            "generated_by": "azzubair.ly",
            "count": len(archived_records),
            "rule": "أرشفة الصيدليات التي مضى على آخر نشاط موثق لها على وسائل التواصل الاجتماعي أكثر من سنتين أو لم تعد صفحاتها متاحة.",
        },
        "archived": archived_records,
    }
    return {"meta": meta, "pharmacies": records, "archived_dataset": archived_dataset}


# ---------------------------------------------------------------------------
# Exports
# ---------------------------------------------------------------------------

CSV_HEADERS = [
    "المعرف",
    "الاسم",
    "الأسماء البديلة",
    "المنطقة",
    "العنوان",
    "خط العرض",
    "خط الطول",
    "الهواتف المحلية",
    "الهواتف الدولية",
    "أنواع الهواتف",
    "واتساب متاح",
    "فيسبوك",
    "الموقع الإلكتروني",
    "رابط الخريطة",
    "تقييم جوجل",
    "عدد مراجعات جوجل",
    "المصادر",
    "ملاحظات",
]


def write_csv(dataset: dict) -> None:
    path = DATA_DIR / "pharmacies.csv"
    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(CSV_HEADERS)
        for r in dataset["pharmacies"]:
            writer.writerow(
                [
                    r["id"],
                    r["name"],
                    " | ".join(r["aliases"]),
                    r["area"],
                    r["address"],
                    r["lat"] if r["lat"] is not None else "",
                    r["lng"] if r["lng"] is not None else "",
                    " | ".join(p["local"] for p in r["phones"]),
                    " | ".join(p["intl"] for p in r["phones"]),
                    " | ".join("جوال" if p["kind"] == "mobile" else "ثابت" for p in r["phones"]),
                    "نعم" if any(p["whatsapp"] for p in r["phones"]) else "لا",
                    r["facebook"] or "",
                    r["website"] or "",
                    r["maps_url"],
                    r["google_rating"] if r["google_rating"] is not None else "",
                    r["google_reviews"] if r["google_reviews"] is not None else "",
                    " | ".join(f"{s['label']}: {s['url']}" for s in r["sources"]),
                    r["notes"],
                ]
            )


NAVY = "0E2438"
TEAL = "0E4A41"
LIGHT_BLUE = "D9E8EE"
PALE_ROW = "F4F7F8"
AMBER = "E3A53A"
INK = "12211D"
WHITE = "FFFFFF"


def write_xlsx(dataset: dict) -> None:
    wb = Workbook()
    ws = wb.active
    ws.title = "الصيدليات"
    ws.sheet_view.rightToLeft = True
    ws.sheet_view.showGridLines = False

    thin = Side(style="thin", color="C9D6DB")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)

    # Title block
    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=len(CSV_HEADERS))
    title_cell = ws.cell(row=1, column=1, value=f"دليل صيدليات طبرق — بيانات التحقق {VERIFIED_ON}")
    title_cell.font = Font(name="Calibri", size=16, bold=True, color=WHITE)
    title_cell.fill = PatternFill("solid", fgColor=NAVY)
    title_cell.alignment = Alignment(horizontal="right", vertical="center")
    ws.row_dimensions[1].height = 30

    ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=len(CSV_HEADERS))
    sub = ws.cell(
        row=2,
        column=1,
        value=(
            f"عدد الصيدليات: {dataset['meta']['count']} | مع هاتف: {dataset['meta']['with_phone']} | "
            f"مع واتساب: {dataset['meta']['with_whatsapp']} | مع فيسبوك: {dataset['meta']['with_facebook']} | "
            "التقييمات الرقمية للزوار تُحفظ في التطبيق ولا تُدرج في هذا الملف."
        ),
    )
    sub.font = Font(name="Calibri", size=11, color=INK)
    sub.fill = PatternFill("solid", fgColor=LIGHT_BLUE)
    sub.alignment = Alignment(horizontal="right", vertical="center")
    ws.row_dimensions[2].height = 22

    header_row = 4
    for col, header in enumerate(CSV_HEADERS, start=1):
        cell = ws.cell(row=header_row, column=col, value=header)
        cell.font = Font(name="Calibri", size=11, bold=True, color=WHITE)
        cell.fill = PatternFill("solid", fgColor=TEAL)
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = border
    ws.row_dimensions[header_row].height = 30

    phone_fmt = "@"
    for row_offset, r in enumerate(dataset["pharmacies"], start=1):
        row = header_row + row_offset
        values = [
            r["id"],
            r["name"],
            " | ".join(r["aliases"]),
            r["area"],
            r["address"],
            r["lat"],
            r["lng"],
            " | ".join(p["local"] for p in r["phones"]),
            " | ".join(p["intl"] for p in r["phones"]),
            " | ".join("جوال" if p["kind"] == "mobile" else "ثابت" for p in r["phones"]),
            "نعم" if any(p["whatsapp"] for p in r["phones"]) else "لا",
            r["facebook"] or "",
            r["website"] or "",
            r["maps_url"],
            r["google_rating"],
            r["google_reviews"],
            " | ".join(s["label"] for s in r["sources"]),
            r["notes"],
        ]
        for col, value in enumerate(values, start=1):
            cell = ws.cell(row=row, column=col, value=value if value is not None else "")
            cell.font = Font(name="Calibri", size=11, color=INK)
            cell.alignment = Alignment(horizontal="right" if col in (2, 3, 4, 5, 17, 18) else "center", vertical="top", wrap_text=col in (3, 5, 17, 18))
            cell.border = border
            if col in (8, 9, 1):
                cell.number_format = phone_fmt
            if row_offset % 2 == 0:
                cell.fill = PatternFill("solid", fgColor=PALE_ROW)
        # Hyperlinks for Facebook and map columns
        fb_cell = ws.cell(row=row, column=12)
        if r["facebook"]:
            fb_cell.hyperlink = r["facebook"]
            fb_cell.font = Font(name="Calibri", size=11, color="1155CC", underline="single")
        map_cell = ws.cell(row=row, column=14)
        map_cell.hyperlink = r["maps_url"]
        map_cell.font = Font(name="Calibri", size=11, color="1155CC", underline="single")

    last_row = header_row + len(dataset["pharmacies"])
    ws.auto_filter.ref = f"A{header_row}:R{last_row}"
    ws.freeze_panes = f"C{header_row + 1}"

    widths = {
        "A": 13, "B": 30, "C": 22, "D": 16, "E": 42, "F": 11, "G": 11,
        "H": 16, "I": 20, "J": 12, "K": 11, "L": 30, "M": 16, "N": 34,
        "O": 10, "P": 11, "Q": 30, "R": 46,
    }
    for col, width in widths.items():
        ws.column_dimensions[col].width = width

    # Summary sheet by area
    ws2 = wb.create_sheet("ملخص المناطق")
    ws2.sheet_view.rightToLeft = True
    ws2.sheet_view.showGridLines = False
    ws2.merge_cells("A1:D1")
    c = ws2["A1"]
    c.value = "توزيع الصيدليات حسب المنطقة / الشارع"
    c.font = Font(name="Calibri", size=14, bold=True, color=WHITE)
    c.fill = PatternFill("solid", fgColor=NAVY)
    c.alignment = Alignment(horizontal="right", vertical="center")
    ws2.row_dimensions[1].height = 28
    headers2 = ["المنطقة / الشارع", "عدد الصيدليات", "لديها هاتف", "لديها واتساب"]
    for col, header in enumerate(headers2, start=1):
        cell = ws2.cell(row=3, column=col, value=header)
        cell.font = Font(name="Calibri", size=11, bold=True, color=WHITE)
        cell.fill = PatternFill("solid", fgColor=TEAL)
        cell.alignment = Alignment(horizontal="center", vertical="center")
        cell.border = border
    areas = dataset["meta"]["areas"]
    for i, (area, count) in enumerate(areas.items(), start=1):
        subset = [r for r in dataset["pharmacies"] if r["area"] == area]
        row = 3 + i
        vals = [area, count, sum(1 for r in subset if r["phones"]), sum(1 for r in subset if any(p["whatsapp"] for p in r["phones"]))]
        for col, val in enumerate(vals, start=1):
            cell = ws2.cell(row=row, column=col, value=val)
            cell.font = Font(name="Calibri", size=11, color=INK)
            cell.alignment = Alignment(horizontal="right" if col == 1 else "center", vertical="center")
            cell.border = border
            if i % 2 == 0:
                cell.fill = PatternFill("solid", fgColor=PALE_ROW)
    total_row = 3 + len(areas) + 1
    ws2.cell(row=total_row, column=1, value="الإجمالي").font = Font(name="Calibri", size=11, bold=True, color=INK)
    ws2.cell(row=total_row, column=2, value=f"=SUM(B4:B{total_row - 1})").font = Font(name="Calibri", size=11, bold=True, color=INK)
    ws2.cell(row=total_row, column=3, value=f"=SUM(C4:C{total_row - 1})").font = Font(name="Calibri", size=11, bold=True, color=INK)
    ws2.cell(row=total_row, column=4, value=f"=SUM(D4:D{total_row - 1})").font = Font(name="Calibri", size=11, bold=True, color=INK)
    for col, width in zip("ABCD", (26, 15, 14, 15)):
        ws2.column_dimensions[col].width = width

    # Methodology sheet
    ws3 = wb.create_sheet("المنهجية والمصادر")
    ws3.sheet_view.rightToLeft = True
    ws3.sheet_view.showGridLines = False
    ws3.merge_cells("A1:B1")
    c = ws3["A1"]
    c.value = "المنهجية والحدود"
    c.font = Font(name="Calibri", size=14, bold=True, color=WHITE)
    c.fill = PatternFill("solid", fgColor=NAVY)
    c.alignment = Alignment(horizontal="right", vertical="center")
    ws3.row_dimensions[1].height = 28
    notes = [
        ("تاريخ التحقق", VERIFIED_ON),
        ("نطاق التغطية", "صيدليات التجزئة داخل نطاق مدينة طبرق الظاهرة في Google Maps وأدلة فيسبوك التجارية."),
        ("المصادر", "Google Maps، صفحات فيسبوك الرسمية، وصفحات فيسبوك المرآة في salons10.com وbusinesses10.com وshops1000.com."),
        ("الاستبعادات", f"استُبعد {len(EXCLUDED)} سجلًا (بيطري، شركات استيراد، كليات، خارج المدينة، سجلات عامة بلا بيانات) ودُمج سجل مكرر واحد."),
        ("الهواتف", "تُعرض الأرقام كما نُشرت، بصيغة محلية ودولية (+218). لا تُستنتج أرقام من معرّفات الصفحات. أزرار واتساب للأرقام الجوالة فقط."),
        ("التقييمات", "أربعة معايير رقمية من 1 إلى 5: السعر المناسب، حسن التعامل، توفر الأدوية، الموقع. لا توجد تعليقات نصية."),
        ("تقييمات جوجل", "تظهر منفصلة كبيانات تعريفية من Google Maps ولا تختلط بتقييمات الزوار في الموقع."),
        ("الأرشفة", f"استُبعد {len(ARCHIVED)} سجل من القائمة النشطة إلى ملف الأرشيف بعد مراجعة النشاط على وسائل التواصل."),
        ("الموقع", "https://azzubair.ly"),
    ]
    for i, (k, v) in enumerate(notes, start=3):
        a = ws3.cell(row=i, column=1, value=k)
        b = ws3.cell(row=i, column=2, value=v)
        a.font = Font(name="Calibri", size=11, bold=True, color=INK)
        b.font = Font(name="Calibri", size=11, color=INK)
        a.alignment = Alignment(horizontal="right", vertical="top", wrap_text=True)
        b.alignment = Alignment(horizontal="right", vertical="top", wrap_text=True)
        a.fill = PatternFill("solid", fgColor=LIGHT_BLUE)
        a.border = border
        b.border = border
        ws3.row_dimensions[i].height = 30 if len(v) < 80 else 48
    ws3.column_dimensions["A"].width = 22
    ws3.column_dimensions["B"].width = 95

    wb.properties.creator = "azzubair.ly"
    wb.properties.title = "دليل صيدليات طبرق"
    wb.save(DATA_DIR / "pharmacies.xlsx")


def write_sources_md(dataset: dict) -> None:
    meta = dataset["meta"]
    lines: list[str] = []
    add = lines.append
    add("# المصادر والمنهجية: دليل صيدليات طبرق")
    add("")
    add(f"تاريخ التحقق: {VERIFIED_ON}. الجهة الناشرة: azzubair.ly.")
    add("")
    add("## الخلاصة الرقمية")
    add("")
    add(f"- إجمالي الصيدليات في الملف النشط: {meta['count']}، وفي الأرشيف: {meta['archived_count']}.")
    add(f"- صيدليات لديها هاتف عام واحد على الأقل: {meta['with_phone']}.")
    add(f"- صيدليات لديها رقم جوال (واتساب محتمل): {meta['with_mobile']}.")
    add(f"- صيدليات لديها صفحة فيسبوك: {meta['with_facebook']}.")
    add(f"- سجلات من أدلة فيسبوك فقط (لم تظهر في Google Maps): {meta['directory_only']}.")
    add(f"- سجلات من صفحات فيسبوك فقط (لم تظهر في Google Maps): {meta['facebook_page_only']}.")
    add(f"- سجلات مستبعدة من قائمة Google Maps: {meta['excluded_candidates']}، وسجلات مكررة مدموجة: {meta['merged_duplicates']}.")
    add("")
    add("## المصادر المستخدمة")
    add("")
    add("1. Google Maps: بحث بعبارات «صيدلية طبرق»، «صيدليات طبرق»، «pharmacy Tobruk» وغيرها، ثم قراءة بطاقات الأماكن (الاسم، العنوان، الهاتف، الإحداثيات، تقييم جوجل).")
    add("2. صفحات فيسبوك الرسمية للصيدليات، إما عبر رابط الموقع في Google Maps أو عبر البحث في الأدلة المرآة.")
    add("3. أدلة تعرض محتوى صفحات فيسبوك: salons10.com وbusinesses10.com وshops1000.com. اعتُمدت فقط الأرقام المنشورة صراحة في حقل هاتف الدليل أو نص المنشور، ولم تُستنتج أرقام من معرّفات الصفحات.")
    add(f"4. منشور فيسبوك العام لصفحة صيدليات طبرق: {FB_POST} (أُضيفت منه أرقام وعناوين صيدليات الشعبية وقباء والوتين، مع مراجعة الصفحات الرسمية عند توفرها).")
    add("5. بحث فيسبوك في صفحات الصيدليات العامة بتاريخ 25 ديسمبر 2026 عبر عبارات مثل «صيدليات طبرق» و«صيدلية في طبرق» و«صيدليه طبرق»، ثم فتح الصفحات التي تحمل اسمًا مطابقًا أو قريبًا وأدلة طبرق في العنوان أو النبذة، وقراءة الهاتف والبريد والعنوان والروابط المنشورة في الصفحة.")
    add("")
    add("## الصفحات الرسمية المُراجعة والمحدّثة")
    add("")
    add("- صيدلية فينيسيا: الصفحة الرسمية «صيدلية فينيسيا / طبرق» — الرقم 0935926069 والعنوان مفترق خليل مصطفى، واستُبدل رقم Google Maps القديم 0927771735.")
    add("- صيدلية الأجيال: الصفحة الرسمية «صيدليه الأجيال طبرق» — الرقم 0920615029 والعنوان حي الحرية خلف مركز طبرق الطبي، واستُبدل رقم Google Maps القديم 0922633089.")
    add("- صيدلية أفريقيا 2: صفحة AfricaPharmacy2 — الرقم المعروض 0915426733، واستُبدل رقم Google Maps القديم 0913560673.")
    add("- صيدلية دوائكم: صفحة Dawaikom — الرقم 0911771991 والعنوان حي الزهور، واستُبدل رقم Google Maps القديم 0919560482.")
    add("- صيدلية دار الشفاء: الصفحة «صيدليه دار الشفاء الحديثه» — الرقم 0921479917.")
    add("- صيدلية الشفاء: الصفحة alshifa.pharmacy.ly — الرقم 0915851823 والعنوان الحامية بجوار مركز الشفاء الطبي.")
    add("- صيدلية الشعلة: الصفحة الرسمية — الرقم 0936252713 والعنوان مقابل مبنى المرافق.")
    add("- صيدلية النجاة: الصفحة الرسمية — الرقم الإضافي 0916012202.")
    add("- صيدلية مصحة عافية: الصفحة الرسمية — الرقم 0921368436.")
    add("- صيدلية عمر المختار البردي: الصفحة الرسمية — الرقم 0911159591.")
    add("")
    add("## مراجعة صفحات فيسبوك (25 ديسمبر 2026)")
    add("")
    add(f"شملت المراجعة {len(FB_ENRICH)} سجلًا أُضيفت إليها بيانات من صفحة فيسبوك عامة، مع إبقاء البيانات السابقة ودمج المصادر. ولم تُستنتج أرقام من معرّفات الصفحات؛ كل رقم مذكور ظهر نصًا على الصفحة أو في المصدر السابق.")
    add("")
    add("### سجلات أُضيف إليها بيانات من صفحات فيسبوك")
    add("")
    active_by_id = {r["id"]: r for r in dataset["pharmacies"]}
    for rid, entry in FB_ENRICH.items():
        record = active_by_id.get(rid)
        label = record["name"] if record else rid
        urls = "، ".join(s["url"] for s in entry.get("sources", []))
        add(f"- {label} ({rid}): {urls}.")
    add("")
    add("### سجلات جديدة من صفحات فيسبوك")
    add("")
    for item in FB_NEW_RECORDS:
        add(f"- {item['name']} — {item['address']} — {item['facebook']}.")
    add("")
    add("### روابط صفحات حُدّثت لسجلات قائمة")
    add("")
    for key in FB_NEW_UPDATES:
        name = next((r["name"] for r in dataset["pharmacies"] if r["id"] == record_id(key)), key)
        add(f"- {name}: {FB_NEW_UPDATES[key].get('facebook', '')}.")
    for rid in sorted(FB_UNARCHIVE):
        record = active_by_id.get(rid)
        if record:
            add(f"- أُعيد إلى القائمة النشطة: {record['name']} ({rid}) بعد ظهور صفحة فيسبوك حالية مطابقة.")
    add("")
    add("## الاستبعادات")
    add("")
    add("| السجل في قائمة Google Maps | السبب |")
    add("| --- | --- |")
    for idx in sorted(EXCLUDED):
        add(f"| {RAW[idx]['name']} | {EXCLUDED[idx]} |")
    add("")
    add("## الدمج والتحقق")
    add("")
    for idx, (target, note) in sorted(MERGED.items()):
        add(f"- «{RAW[target]['name']}»: {note}.")
    add("- «صيدلية الحرمين»: دليل فيسبوك باسم «صيدليتي» في العنوان نفسه وبالهاتف نفسه (0925803938)، وصفحة الدليل تحمل الرابط ALHARMIN.PHARMACY.")
    add("- «صيدلية المهدي»: رُبطت أرقام الفروع الثلاثة كما وردت في منشور صفحة الصيدليات: الفرع الأول 0924444925 (مع 0918387619 من صفحة الصيدلية)، فرع السنينات 0924444926، المركزية/مجمع دربن 0924444927 و0917267510. وأُضيف فرع شارع فلسطين (0928836888) من صفحة الدليل.")
    add("- «صيدلية إشبيليا»: الرقم 0927821427 للفرع الرئيسي و0923914356 لفرع رابعة وفق منشور الصفحة؛ سجل Google «إشبيليا 2» يحمل الرقم الثاني.")
    add("- «فارمسي ون»: الرقم 0928482829 من الدليل ومنشور الصفحة، و0922212216 من منشور الحجز والاستفسار.")
    add("- «صيدلية الألاء»: الرقم 0922354073 من Google Maps و0919662631 منشور كرقم واتساب على الصفحة.")
    add("- «صيدلية صحتي»: الرقم 0925776041 من Google Maps و0925518609 منشور على الصفحة.")
    add("- «فارمسي ون» و«صيدلية اليُسر» و«صيدلية الهلال»: بيانات إضافية من أدلة فيسبوك المرآة.")
    add("- أدلة فيسبوك ليست المصدر الرسمي للصفحة، بل وسيط يعرض محتواها؛ اعتُمدت فقط عندما يتطابق الاسم أو العنوان أو الهاتف مع سجل آخر أو يكون النص صريحًا.")
    add("")
    add("## سجلات أدلة أُضيفت ولم تظهر في Google Maps")
    add("")
    for item in [apply_new_record_update(i) for i in NEW_RECORDS] + FB_NEW_RECORDS:
        phone = "، ".join(p[0] for p in item.get("phones", [])) or "لا يوجد هاتف عام"
        add(f"- {item['name']} — {item['address']} — {phone}.")
    add("")
    add("## سجلات أدلة مستبعدة")
    add("")
    for name, reason, url in DIRECTORY_EXCLUSIONS:
        add(f"- {name}: {reason}. المصدر: {url}")
    add("")
    add("## الأرشيف: سجلات أُزيلت من القائمة النشطة")
    add("")
    add("تُحفظ السجلات المؤرشفة في `data/archived-pharmacies.json` مع سبب الأرشفة وتاريخه والأدلة المتاحة.")
    add("")
    for record in dataset["archived_dataset"]["archived"]:
        archive = record["archive"]
        last = archive.get("last_activity") or "غير محدد"
        add(f"- {record['name']} ({record['id']}) — آخر نشاط موثق: {last} — تاريخ الأرشفة: {archive['archived_on']} — السبب: {archive['reason']}")
    add("")
    add("## حدود البيانات")
    add("")
    add("- البيانات لحظية من حيث المصدر لكنها قابلة للتغير: قد تُغلق صيدلية أو يتغير رقمها أو صفحتها دون إشعار.")
    add("- لم تُتحقق كل الأرقام باتصال هاتفي مباشر؛ التصنيف «مُدرج» يعني ظهوره في مصدر عام بتاريخ التحقق.")
    add("- أرقام الجوال بصيغة 09x تُعد قابلة لواتساب تقنيًا، لكن تفعيل واتساب على الرقم يعتمد على تسجيله لدى المنصة.")
    add("- يحمل كل سجل تاريخ تحقق خاصًا به (verified_on) مشتقًا من أحدث مصدر مسجل له، إضافة إلى رابط اتجاهات (directions_url) مبني على إحداثياته أو على اسمه وعنوانه.")
    add("- تقييمات جوجل المعروضة في الملف هي لقطات بتاريخ التحقق وتظهر في الموقع كبيانات تعريفية منفصلة عن تقييمات الزوار.")
    add("- التقييمات الرقمية للزوار والاقتراحات وبلاغات البيانات وتعديلات المشرفين تُحفظ في قاعدة بيانات Supabase للمشروع وليست جزءًا من ملفات البيانات الثابتة. تُدمج تعديلات المشرفين المرئية على البيانات الأساسية وقت التشغيل عبر دالة get_pharmacy_overrides.")
    add("")
    (ROOT / "SOURCES.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    dataset = build()
    (DATA_DIR / "pharmacies.json").write_text(json.dumps({"meta": dataset["meta"], "pharmacies": dataset["pharmacies"]}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    (DATA_DIR / "archived-pharmacies.json").write_text(json.dumps(dataset["archived_dataset"], ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    write_csv(dataset)
    write_xlsx(dataset)
    write_sources_md(dataset)
    sync_static_html(dataset["meta"])
    downloads = ROOT / "public" / "downloads"
    downloads.mkdir(parents=True, exist_ok=True)
    for name in ("pharmacies.csv", "pharmacies.xlsx"):
        (downloads / name).write_bytes((DATA_DIR / name).read_bytes())
    public_data = ROOT / "public" / "data"
    public_data.mkdir(parents=True, exist_ok=True)
    (public_data / "pharmacies.json").write_bytes((DATA_DIR / "pharmacies.json").read_bytes())
    meta = dataset["meta"]
    print(f"Built {meta['count']} pharmacies ({meta['archived_count']} archived)")
    for k in ("with_phone", "with_mobile", "with_whatsapp", "with_facebook", "with_google_rating", "directory_only", "facebook_page_only", "excluded_candidates", "merged_duplicates"):
        print(f"  {k}: {meta[k]}")
    print("  areas:", json.dumps(meta["areas"], ensure_ascii=False))


if __name__ == "__main__":
    main()
