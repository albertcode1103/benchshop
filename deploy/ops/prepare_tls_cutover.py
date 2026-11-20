"""Prepare the Web port change and its rollback from reviewed Nginx config bytes."""

import argparse
import hashlib
import json
from pathlib import Path
import re


WEB_ORIGIN = re.compile(rb'(?m)^([ \t]*proxy_pass[ \t]+http://web:)80(?=[ \t]*;[ \t]*(?:#[^\r\n]*)?\r?$)')


def prepare_tls_cutover(source: Path, expected_sha256: str, output: Path) -> None:
    old = source.read_bytes()
    old_sha256 = hashlib.sha256(old).hexdigest()
    if old_sha256 != expected_sha256.lower():
        raise ValueError('TLS rollback config SHA-256 does not match the reviewed source')

    new, count = WEB_ORIGIN.subn(rb'\g<1>8080', old)
    if count != 1 or len(re.findall(rb'\bproxy_pass\s+http://web:80\s*;', old)) != 1:
        raise ValueError('Expected exactly one standalone Web :80 proxy_pass directive')

    output.mkdir(mode=0o700)
    (output / 'rollback.conf').write_bytes(old)
    (output / 'candidate.conf').write_bytes(new)
    digests = {'rollback.conf': old_sha256, 'candidate.conf': hashlib.sha256(new).hexdigest()}
    (output / 'sha256.json').write_text(json.dumps(digests, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='Reviewed copy of the current TLS site config')
    parser.add_argument('expected_sha256', help='Previously verified SHA-256 of the source')
    parser.add_argument('output', type=Path, help='New private directory for both configs and their hashes')
    arguments = parser.parse_args()
    try:
        prepare_tls_cutover(arguments.source, arguments.expected_sha256, arguments.output)
    except (OSError, ValueError) as error:
        parser.exit(1, f'{error}\n')
