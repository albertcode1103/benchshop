"""Read-only release check. Preserve Trivy findings, including mitigated ones."""
import json
from pathlib import Path
import subprocess

check = """
from PIL import Image
import PIL,importlib.util,pathlib,io,json
assert all(importlib.util.find_spec('PIL.'+x) is None for x in ('ImageMath','_imagingmath'))
files = sorted(p.name for p in pathlib.Path(PIL.__file__).parent.rglob('*')
               if any(s in p.name.lower() for s in ('imagemath','imagingmath')))
assert set(files) <= {'_imagingmath.pyi','ImageMath.pyi'}, files
for fmt in ('PNG','JPEG','WEBP'):
    buf=io.BytesIO()
    Image.new('RGB',(21,13)).save(buf,fmt)
    decoded=Image.open(buf)
    decoded.load()
    assert decoded.size==(21,13)
print(json.dumps(dict(version=PIL.__version__,matching_files=files,codecs=['PNG','JPEG','WEBP'])))
"""
if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("assertions required")
    pins = json.loads(Path("verified.json").read_bytes())
    assert set(pins) == {f"{role}-0040-app-{day}" for role in ("api","web","tls")
                         for day in ("20261208","20261224")}
    for key,row in pins.items():
        report=json.loads(Path(key+".json").read_bytes())
        assert report["Metadata"]["ImageID"]==row["id"] and report["Results"]
        risks=[(v["VulnerabilityID"],v["Severity"]) for r in report["Results"]
               for v in r.get("Vulnerabilities",[])]
        result=dict(image=key,id=row["id"],raw_findings=risks)
        if key.startswith("api-"):
            assert any(v.get("PkgName","").lower()=="pillow" for r in report["Results"]
                       for v in r.get("Vulnerabilities",[]) if v["VulnerabilityID"]=="CVE-2026-137940")
            result["runtime"]=json.loads(subprocess.check_output(["docker","run","--rm","--pull=never",
                "--read-only","--network","none","--cap-drop","ALL","--security-opt","no-new-privileges",
                "--memory","256m","--cpus","0.5","--entrypoint","python",row["id"],"-B","-c",check],timeout=90))
            result["review"]="affected components absent; no waiver"
        print(json.dumps(result),flush=True)
        assert risks == ([("CVE-2026-137940","MEDIUM")] if key.startswith("api-") else [])

