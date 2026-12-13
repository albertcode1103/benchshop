import os
from pathlib import Path
import subprocess
import sys

def test_progress_precedence_and_pagination(tmp_path):
    script = '''
from backend.database_upgrade import upgrade_database
from backend.database import get_connection
from backend.inquiry_repository import InquiryError, get_customer_inquiry, list_customer_inquiries, list_staff_inquiries, update_staff_inquiry
upgrade_database()
with get_connection() as db:
    db.execute("INSERT INTO users(id,email,role) VALUES('qa','qa@example.test','admin')")
    db.execute("INSERT INTO users(id,email,role) VALUES('qa2','qa2@example.test','sales')")
    for name,state in [('new','new'),('draft','quoted'),('sent','quoted'),('archived','quoted'),('closed','closed'),('cancelled','cancelled')]:
        db.execute("INSERT INTO customer_inquiries(id,inquiry_number,created_by,source_type,status,item_count,idempotency_key) VALUES(?,?,'qa','cart',?,1,?)",(name,name,state,name))
    for name,states in [('draft',['draft']),('sent',['draft','sent']),('archived',['archived']),('closed',['sent']),('cancelled',['draft'])]:
        for i,state in enumerate(states):
            db.execute("INSERT INTO commerce_quotes(id,user_id,items_json,source_type,source_document_id,lifecycle_status) VALUES(?,?,'[]','inquiry',?,?)",(name+str(i),'qa2' if i else 'qa',name,state))
            if state == 'sent':
                db.execute("INSERT INTO quote_deliveries(id,quote_id,recipient_user_id,delivered_by) VALUES(?,?,'qa',?)",(name+str(i),name+str(i),'qa2' if i else 'qa'))
expected={'new':'new','draft':'pending','sent':'sent','archived':'archived','closed':'closed','cancelled':'cancelled'}
for ident,status in expected.items():
    result=list_staff_inquiries('qa','admin',1,1,status='business_'+status)
    assert result['total']==1 and result['items'][0]['id']==ident and result['items'][0]['business_status']==status, result
    assert list_staff_inquiries('qa','admin',2,1,status='business_'+status)['items']==[]
for stage,ids in [('waiting',{'new'}),('working',{'draft','archived'}),('delivered',{'sent'}),('ended',{'closed','cancelled'})]:
    for listing in (list_staff_inquiries('qa','admin',status=stage), list_customer_inquiries('qa',status=stage)):
        assert {r['id'] for r in listing['items']} == ids
        assert all(r['stage'] == stage for r in listing['items'])
    assert all(get_customer_inquiry(i,'qa')['stage'] == stage for i in ids)
from backend.config_routes import staff_inquiry
from backend.quote_repository import quote_source_summaries
with get_connection() as db:
    db.execute("UPDATE customer_inquiries SET status='closed' WHERE id='archived'")
for actor,role,ids in [('qa','sales',['archived0']), ('qa2','sales',[]), ('qa2','admin',['archived0'])]:
    detail = staff_inquiry('archived', user={'id':actor,'role':role})
    assert [link['id'] for link in detail['quote_links']] == ids, (actor,role,detail['quote_links'])
    assert all(link['lifecycle_status']=='archived' for link in detail['quote_links'])
    assert detail['quote_count']==0 and detail['own_latest_quote_id'] is None
assert quote_source_summaries('inquiry',['archived'],'qa')['archived']['quote_links']==[]
with get_connection() as db:
    db.execute("UPDATE commerce_quotes SET lifecycle_status='sent' WHERE id='sent0'")
    db.execute("INSERT INTO quote_deliveries(id,quote_id,recipient_user_id,delivered_by) VALUES('extra','sent0','qa','qa')")
    db.execute("UPDATE quote_deliveries SET status='withdrawn' WHERE quote_id='sent1'")
assert get_customer_inquiry('sent','qa')['stage']=='delivered'
with get_connection() as db:
    db.execute("UPDATE quote_deliveries SET status='withdrawn' WHERE quote_id='sent0'")
assert get_customer_inquiry('sent','qa')['stage']=='working'
fresh = get_customer_inquiry('new','qa')
try:
    update_staff_inquiry('new','qa','admin',fresh['version'],status='quoted')
except InquiryError as exc:
    assert str(exc) == 'INQUIRY_STATUS_TRANSITION_INVALID'
else:
    raise AssertionError('A manual status update must not fabricate a quote conversion')
with get_connection() as db:
    db.execute("UPDATE quote_deliveries SET status='delivered',recipient_user_id='qa2' WHERE quote_id='sent1'")
assert get_customer_inquiry('sent','qa')['stage']=='working'
'''
    result = subprocess.run([sys.executable, "-X", "utf8", "-c", script], cwd=Path(__file__).resolve().parents[1], env=dict(os.environ, BOTEN_DATABASE_PATH=str(tmp_path / "progress.db")), capture_output=True, text=True, encoding="utf-8", timeout=120)
    assert result.returncode == 0, result.stdout + result.stderr
