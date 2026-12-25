"""NAS-only isolated adapter test. No host ports, Docker socket mounts or external network."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import uuid

sys.path.insert(0, "review")
import tls_switch_0040_r2 as tls
import fullstack_rollback_0040_r2 as full
from recovery import check_db
from relay import Pending
from transition import Transition, mirror

assert __debug__ and os.getuid() == 1000
os.umask(0o077)
root = Path.cwd()
prefix = "benchshop-p0-" + uuid.uuid4().hex[:12]
label = "benchshop.p0=" + prefix
name = prefix + "-tls"
files = root / "inputs/fixtures"
template = files / "compose.ecs.0040.yml"
pins = json.loads(Path("verified.json").read_bytes())
images = {side: {k: pins[k+"-0040-app-"+day]["id"] for k in ("api","web","tls")}
          for side, day in [("candidate","20261224"),("rollback","20261208")]}
images["previous"] = dict(tls.common.PREVIOUS, tls=pins["tls-0040-app-20261208"]["parent"])
manifest = dict(plan_id="20261224T120000Z", maintenance_marker="ecs-0039", images=images,
                artifacts={"compose":dict(path=str(template), sha256=tls.common.COMPOSE_0040)})
for k, filename in tls.CONFIG_FILENAMES.items():
    manifest["artifacts"][k] = dict(path=str(files/filename), sha256=tls.common.TLS_CONFIG_PINS[k])
auth = dict(authorized_by="synthetic-drill", reason="isolated test", post_open_authorized=True)


def docker(*args, stdin=None):
    result = subprocess.run(["docker", *args], input=stdin, text=True, capture_output=True, timeout=360)
    if result.returncode:
        raise RuntimeError(args[0] + " " + result.stderr[-600:])
    return result.stdout.strip()


def inspect(n):
    assert n.startswith(prefix+"-")
    obj = json.loads(docker("inspect", n))[0]
    assert obj["Config"]["Labels"]["benchshop.p0"] == prefix and not obj["HostConfig"]["PortBindings"]
    assert obj["HostConfig"]["NetworkMode"] == prefix
    return obj


def mount(src, dst, mode="ro"):
    return ["-v", str(src)+":"+dst+":"+mode]


def create(n, role, image, extra, cmd, start=True):
    assert n.startswith(prefix+"-")
    docker("create","--name",n,"--pull=never","--network",prefix,"--network-alias",role,
           "--label",label,"--user","1000:1000","--cap-drop","ALL","--security-opt","no-new-privileges",
           "--memory","768m","--cpus","1","--pids-limit","128",*extra,image,*cmd)
    assert inspect(n)["Image"] == image
    if start:
        docker("start", n)


# Exercise the real entrypoint and mount layout. The isolated network publishes no host ports.
spec = tls.capture_container_spec
tls.NETWORK = prefix
def no_ports(bindings):
    assert not bindings
    return {}
tls._normalize_ports = no_ports


class Transport:
    fault = False

    def create(self, values):
        n = values[values.index("--name")+1]
        assert values[:3] == ["docker","create","--pull=never"] and n.startswith(prefix+"-")
        assert values[values.index("--network")+1] == prefix and "-p" not in values
        assert all("src="+str(work)+"/" in v or "src="+str(files)+"/" in v for v in values if "src=" in v)
        launch = values[1:]
        launch[1:1] = ["--label",label,"--network-alias",tls.HOST,"--pids-limit","128",
                       "--cpus","1","--memory","320m","--security-opt","no-new-privileges"]
        if self.fault and images["candidate"]["tls"] in launch:
            launch[-3:]=["nginx","-c","/absent.conf"]
        docker(*launch)
        inspect(n)

    def inspect_container(self,n):
        if n in ("benchshop-production-api-1","benchshop-production-web-1"):
            n = prefix+"-"+n.split("-")[2]
            obj=inspect(n)
            labels=obj["Config"]["Labels"]
            key="com.docker.compose.project.config_files"
            assert labels[key]==str(work/"isolated.yml") and labels["com.docker.compose.project"]==prefix
            labels[key]=str(template)
            return obj
        return inspect(n)

    def stop(self,n):
        inspect(n)
        docker("stop","-t","15",n)

    def start(self,n):
        inspect(n)
        docker("start",n)

    def rename(self,n,new):
        inspect(n)
        assert new.startswith(prefix+"-")
        docker("rename",n,new)


transport = Transport()


def observe():
    obj = inspect(name)
    site = Path(spec(obj,controller.config_by_path)["site_source"])
    conf = docker("exec",name,"nginx","-T")
    actual = docker("exec",name,"sha256sum",tls.SITE_TARGET).split()[0]
    routes = {k:v for k,v in tls.PUBLIC_ROUTES.items() if "proxy_pass "+v+";" in conf}
    return dict(image_id=obj["Image"],host_sha256=hashlib.sha256(site.read_bytes()).hexdigest(),
                container_sha256=actual,loaded_current=site.read_text().strip() in conf,routes=routes)


class Probe:
    def call(self,path,port):
        host = tls.HOST if port in (80,8443) else ("web" if port==8080 else "api")
        script = """import ssl,json,http.client,sys
host,path,port=sys.argv[1:]
port=int(port)
c=http.client.HTTPSConnection(host,port,timeout=5,context=ssl.create_default_context(cafile='/drill-ca.pem')) if port==8443 else http.client.HTTPConnection(host,port,timeout=5)
c.request('GET',path)
r=c.getresponse()
print(json.dumps(dict(code=r.status,marker=r.getheader('X-BenchShop-Maintenance',''),location=r.getheader('Location',''),body=r.read(150).decode(errors='ignore'))))
"""
        return json.loads(docker("exec",prefix+"-probe","python","-c",script,host,path,str(port)))

    def public(self,path):
        return self.call(path,8443)

    def private(self,path):
        return tls.CurlProbes(container=name).private(path)

    def http_root(self):
        return self.call("/",80)

    def application_wechat_enabled(self):
        return json.loads(self.call("/api/v1/auth/wechat/available",8080)["body"])["enabled"]

    def wechat_enabled(self):
        return json.loads(self.call("/api/v1/auth/wechat/available",8001)["body"])["enabled"]

    def application_ready(self):
        for _ in range(35):
            try:
                if self.call("/api/v1/ready",8001)["code"]==200 and self.call("/",8080)["code"]==200:
                    return self.wechat_enabled() is False
            except RuntimeError:
                pass
            time.sleep(1)
        return False


probe = Probe()


def services(path,api,web):
    assert Path(path)==template and hashlib.sha256(template.read_bytes()).hexdigest()==tls.common.COMPOSE_0040
    config=template.read_text().split("    ports:")[0].replace("restart: unless-stopped","restart: 'no'")
    config=config.replace("    env_file:\n      - deploy/.env\n","").replace("      BOTEN_ENV:", "      BOTEN_CORS_ORIGINS: https://"+tls.HOST+":8443\n      BOTEN_ENV:")
    config=config.replace("    expose:", "      - "+str(work/"cert")+":/drill-ca.pem:ro\n    expose:")
    config=config.replace("./deploy/ecs-web/",str(root)+"/").replace("cpus: 2.0","cpus: 1.0")
    for role,image in (("api",api),("web",web)):
        config=config.replace("  "+role+":\n    image:", "  "+role+":\n    container_name: "+prefix+"-"+role+"\n    labels: ["+label+"]\n    image:")
        os.environ["BENCHSHOP_"+role.upper()+"_IMAGE"]=image
    os.environ["BOTEN_DATA_DIR"]=str(data)
    config+="\nnetworks:\n  default:\n    external: true\n    name: "+prefix+"\n"
    assert "ports:" not in config and ".env" not in config and config.count("container_name:")==2
    (work/"isolated.yml").write_text(config)
    docker("compose","-p",prefix,"-f",str(work/"isolated.yml"),"up","--no-build","--pull","never","--force-recreate","-d","--wait","--wait-timeout","90")
    assert probe.application_ready()


def stopped():
    return all(not inspect(prefix+"-"+k)["State"]["Running"] for k in ("api","web"))


def pause():
    assert probe.public("/")["code"]==503
    for role in ("web","api"):
        n=prefix+"-"+role
        transport.stop(n)
        assert inspect(n)["State"]["ExitCode"] in (0,143)
    return stopped()


def db_info():
    check_db(data)
    return dict(integrity="ok",alembic_revision="20261122_0040",foreign_key_violations=0)


def ack(src, row):
    return mirror(remote,src,row)


def quotes(folder):
    with sqlite3.connect((folder/"boten.db").as_uri()+"?mode=ro",uri=True) as db:
        return db.execute("select count(*) from commerce_quotes").fetchone()[0]


def stages(_):
    return dict(completed=list(full.STAGES[:stage]))


def launch_tls(side,state):
    base=dict(ports={}, restart={"Name":"no"}, network=prefix, user="", working_dir="/",
              stop_signal="SIGQUIT", readonly=False,tmpfs={},cap_add=[],cap_drop=[],security_opt=[],
              entrypoint="/docker-entrypoint.sh", cmd=["nginx","-g","daemon off;"])
    transport.create(tls.build_create_args(base,images[side]["tls"],
                     str(files/tls.CONFIG_FILENAMES[tls.CONFIG_STATES[state]]),name))
    transport.start(name)


def exercise():
    global stage, controller
    subprocess.run(["openssl","req","-x509","-nodes","-newkey","rsa:2048","-days","1",
                    "-subj","/CN="+tls.HOST,"-addext","subjectAltName=DNS:"+tls.HOST,
                    "-keyout",work/"key","-out",work/"cert"],check=True,stderr=subprocess.DEVNULL)
    cert = work/"certificates"
    cert.mkdir(mode=0o700)
    tls.CERT_SOURCE = str(cert)
    shutil.copyfile(work/"cert",cert/"benchshop-fullchain.pem")
    (work/"key").rename(cert/"benchshop.key")
    create(prefix+"-probe","probe",images["candidate"]["api"],["--entrypoint","python",
           *mount(work/"cert","/drill-ca.pem")],["-c","import time;time.sleep(3600)"])
    create(prefix+"-init","init",images["candidate"]["api"],[*env,*mount(data,"/data","rw"),
           "--entrypoint","python"],["-m","backend.database_upgrade","--initialize"])
    assert docker("wait",prefix+"-init")=="0"
    db_info()
    stage=3
    controller=tls.TlsController(manifest,docker=transport,observe=observe,probe=probe,stages=stages,
        receipt_dir=receipts,container=name,enforce_permissions=False,wait_attempts=4,wait_interval=.6)
    launch_tls("previous","maintenance")
    transport.fault=True
    try:
        controller.switch_candidate()
    except tls.TlsControlError as exc:
        print("fault:",str(exc)[:140],flush=True)
    else:
        raise RuntimeError("injection not rejected")
    assert observe()["image_id"]==images["rollback"]["tls"] and probe.public("/")["code"]==503
    for n in docker("ps","-a","--filter","label="+label,"--format","{{.Names}}").splitlines():
        obj=inspect(n)
        if obj["Image"]==images["previous"]["tls"]:
            assert not obj["State"]["Running"]
    print("first switch rejected, patched maintenance 503; original stopped",flush=True)
    transport.fault=False
    transport.stop(name)
    docker("rm",name)
    launch_tls("candidate","maintenance")
    services(template,images["candidate"]["api"],images["candidate"]["web"])
    pause()
    vault=work/"vault"
    vault.mkdir()
    runner=Transition(controller,transport,services,probe,stages,manifest,receipts,data,vault,ack,production=False)
    media=data/"uploads/catalog/sample.txt"
    media.write_text("original")
    stage=2
    final=runner.boundary()
    assert quotes(data)==0
    stage=4
    runner.rollback(final,auth,after=False)
    assert quotes(data)==0
    print("preopen rollback verified: 0040 same data, redirect, HTTPS, Web/API/TLS, WeChat off",flush=True)
    controller.rollback_to_maintenance(auth)
    pause()
    transport.stop(name)
    docker("rm",name)
    launch_tls("previous","maintenance")
    stage=3
    runner.candidate(final)
    stage=4
    controller.private()
    stage=5
    runner.open(final)
    print("candidate Compose + private 9443 and public HTTPS verified")
    stage=6
    script=Path("probe.py").read_text().split("from pathlib import Path\nexisting=")[0]
    result=json.loads(docker("exec","-i",prefix+"-api","python","-","candidate","synthetic",stdin=script).splitlines()[-1])
    assert result["draft_and_received_total"]==2500 and result["quote_recipient_matches_login"] and quotes(data)==1
    print("post-open new synthetic quote",result["customer_pdf"],flush=True)
    media.write_text("new")
    # Disconnect after a single durable export, then resume using the same stopped containers.
    controller.rollback_to_maintenance(auth)
    runner.backup.pause(auth)
    delayed=[]
    def stage_copy(src,row):
        delayed.append(dict(row))
        assert ack(src,row)==row["sha256"]
        raise Pending()
    runner.backup.ack=stage_copy
    try:
        runner.backup.protect(runner.pid,auth)
    except Pending:
        pass
    assert len(delayed)==1 and quotes(data)==1 and stopped()
    def confirm(src,row):
        from receiver import attest
        assert row==delayed[0]
        return attest(remote/row["id"],row)["sha256"]
    runner.backup.ack=confirm
    runner.backup.protected=runner.backup.finish(delayed[0])
    result=runner.rollback(final,auth,after=True,difference="retain synthetic delta for review")
    saved=result["new_write_export"]["id"]
    assert quotes(data)==0 and quotes(vault/saved/"data")==quotes(remote/saved)==1
    assert media.read_text()=="original" and (remote/saved/"uploads/catalog/sample.txt").read_text()=="new"
    print("media restored, new upload retained on separate filesystem")
    assert quotes(work/result["restore"]["retained"])==1
    print("postopen rollback verified: final=0 protected=1 retained=1 restored=0, HTTPS 200",flush=True)


env=["-e","BOTEN_ENV=production","-e","BOTEN_DATABASE_PATH=/data/boten.db","-e","BOTEN_UPLOAD_DIR=/data/uploads/catalog",
     "-e","BOTEN_WECHAT_WEB_ENABLED=0","-e","BOTEN_CORS_ORIGINS=https://"+tls.HOST+":8443"]
receipts=root/prefix
receipts.mkdir()
with tempfile.TemporaryDirectory(dir="/dev/shm",prefix=prefix) as tmp, tempfile.TemporaryDirectory(dir=root,prefix="copy-") as copy:
    remote=Path(copy)
    work=Path(tmp)
    data=work/"data"
    (data/"uploads/catalog").mkdir(parents=True)
    docker("network","create","--internal","--label",label,prefix)
    try:
        assert docker("network","inspect","--format","{{.Internal}}",prefix)=="true"
        exercise()
    finally:
        for n in docker("ps","-a","--filter","label="+label,"--format","{{.Names}}").splitlines():
            inspect(n)
            docker("rm","-f",n)
        docker("network","rm",prefix)
        assert not docker("ps","-aq","--filter","label="+label)
print("DRILL_OK",prefix)

