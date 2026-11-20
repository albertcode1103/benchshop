"""Read-only inquiry/quote reconciliation; reports IDs, never contact data."""
import argparse
from contextlib import closing
import json
from pathlib import Path
import sqlite3


def audit_quote_links(path: Path) -> dict:
    with closing(sqlite3.connect(Path(path).resolve().as_uri() + '?mode=ro', uri=True)) as db:
        db.row_factory = sqlite3.Row
        db.execute('PRAGMA query_only=ON')
        # One read transaction gives every relationship the same database view.
        db.execute('BEGIN')
        inquiries = [dict(row) for row in db.execute('SELECT id,status,converted_quote_id FROM customer_inquiries ORDER BY id')]
        quotes = [dict(row) for row in db.execute('SELECT id,source_type,source_document_id,source_inquiry_id,lifecycle_status FROM commerce_quotes ORDER BY id')]
        by_id = {quote['id']: quote for quote in quotes}
        inquiry_ids = {inquiry['id'] for inquiry in inquiries}
        issues = []
        for inquiry in inquiries:
            identity = inquiry['id']
            related = [quote for quote in quotes if quote['source_type'] == 'inquiry' and quote['source_document_id'] == identity]
            first = inquiry['converted_quote_id']
            if first and (first not in by_id or by_id[first]['source_type'] != 'inquiry' or by_id[first]['source_document_id'] != identity):
                issues.append({'code': 'FIRST_QUOTE_REFERENCE_INVALID', 'inquiry_id': identity, 'quote_id': first})
            elif inquiry['status'] == 'quoted' and not related:
                issues.append({'code': 'QUOTED_WITHOUT_QUOTE', 'inquiry_id': identity})
            elif related and not first:
                issues.append({'code': 'QUOTE_WITHOUT_CONVERSION', 'inquiry_id': identity, 'quote_ids': [quote['id'] for quote in related]})
        for quote in quotes:
            if quote['source_type'] == 'inquiry' and quote['source_document_id'] not in inquiry_ids:
                issues.append({'code': 'QUOTE_SOURCE_INQUIRY_MISSING', 'quote_id': quote['id'], 'inquiry_id': quote['source_document_id']})
            if quote['source_type'] == 'inquiry' and quote['source_inquiry_id'] and quote['source_inquiry_id'] != quote['source_document_id']:
                issues.append({'code': 'QUOTE_INQUIRY_REFERENCE_MISMATCH', 'quote_id': quote['id']})
        return {'read_only': True, 'inquiries': len(inquiries), 'quotes': len(quotes), 'issues': issues}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('database', type=Path)
    print(json.dumps(audit_quote_links(parser.parse_args().database), ensure_ascii=False))
