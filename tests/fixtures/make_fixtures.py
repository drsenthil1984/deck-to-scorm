"""Regenerate the test fixtures: sample.pptx, sample.docx and xss.pptx.

Needs python-pptx and python-docx (pip install python-pptx python-docx).
Run from anywhere: python3 tests/fixtures/make_fixtures.py
The committed fixtures are what the tests expect; only rerun this if you
change the fixtures on purpose, then update the expectations in tests/.
"""
import os, random, struct, zipfile, zlib
from pathlib import Path
from pptx import Presentation
from pptx.util import Inches
from docx import Document

HERE = Path(__file__).parent
random.seed(1)


def png(w, h):
    raw = b''.join(b'\x00' + bytes(random.randrange(256) for _ in range(w * 3)) for _ in range(h))
    def ch(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + ch(b'IDAT', zlib.compress(raw)) + ch(b'IEND', b'')


img = HERE / '_img.png'
img.write_bytes(png(120, 80))

# ---------- sample.pptx: 6 slides covering every auto layout ----------
p = Presentation()
s = p.slides.add_slide(p.slide_layouts[0]); s.shapes.title.text = 'Customer Service Excellence'; s.placeholders[1].text = 'Delivering great experiences'
def bul(title, items, notes=None, pic=False):
    s = p.slides.add_slide(p.slide_layouts[1]); s.shapes.title.text = title
    tf = s.placeholders[1].text_frame
    first, *rest = items
    tf.text = first if isinstance(first, str) else first[0]
    for it in rest:
        para = tf.add_paragraph()
        if isinstance(it, tuple): para.text, para.level = it
        else: para.text = it
    if notes: s.notes_slide.notes_text_frame.text = notes
    if pic: s.shapes.add_picture(str(img), Inches(6), Inches(4), Inches(3))
bul('Core values', ['Empathy: understanding the customer feeling and perspective', 'Ownership: taking responsibility for solving the problem end to end', 'Clarity: explaining next steps in plain simple language', 'Speed: responding quickly while keeping quality high'], notes='Ask learners which value they find hardest.')
bul('Handling a complaint: the process', ['Listen to the whole story without interrupting', 'Apologise sincerely for the experience', 'Investigate the root cause with the right team', 'Resolve the issue and confirm the fix', 'Follow up within two days'], pic=True)
bul('Service standards', ['80% of calls answered within 20 seconds', '95% customer satisfaction target', '24 hours maximum email response time'])
bul('Tone of voice', ['Be warm', ('Use the customer name naturally', 1), ('Smile while you talk on the phone', 1), 'Be precise', ('Avoid jargon and internal acronyms', 1)])
s = p.slides.add_slide(p.slide_layouts[5]); s.shapes.title.text = 'Escalation matrix'
t = s.shapes.add_table(4, 3, Inches(1), Inches(2), Inches(8), Inches(2)).table
for r, row in enumerate([['Issue', 'Owner', 'Deadline'], ['Billing error', 'Finance team', '2 days'], ['Outage', 'Engineering on-call', '2 hours'], ['Complaint about staff', 'Team lead', '1 day']]):
    for c, v in enumerate(row): t.cell(r, c).text = v
tmp = HERE / '_tmp.pptx'; p.save(tmp)

# add a legacy PowerPoint comment to slide 3
zin = zipfile.ZipFile(tmp); zout = zipfile.ZipFile(HERE / 'sample.pptx', 'w', zipfile.ZIP_DEFLATED)
for it in zin.infolist():
    d = zin.read(it.filename)
    if it.filename == '[Content_Types].xml':
        d = d.replace(b'</Types>', b'<Override PartName="/ppt/comments/comment1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.comments+xml"/><Override PartName="/ppt/commentAuthors.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.commentAuthors+xml"/></Types>')
    if it.filename == 'ppt/slides/_rels/slide3.xml.rels':
        d = d.replace(b'</Relationships>', b'<Relationship Id="rIdC1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="../comments/comment1.xml"/></Relationships>')
    if it.filename == 'ppt/_rels/presentation.xml.rels':
        d = d.replace(b'</Relationships>', b'<Relationship Id="rIdCA" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/commentAuthors" Target="commentAuthors.xml"/></Relationships>')
    zout.writestr(it, d)
zout.writestr('ppt/commentAuthors.xml', '<?xml version="1.0" encoding="UTF-8"?><p:cmAuthorLst xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cmAuthor id="0" name="Reviewer" initials="R" lastIdx="1" clrIdx="0"/></p:cmAuthorLst>')
zout.writestr('ppt/comments/comment1.xml', '<?xml version="1.0" encoding="UTF-8"?><p:cmLst xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cm authorId="0" dt="2026-12-01T10:00:00" idx="1"><p:pos x="10" y="10"/><p:text>Animate these steps sequentially, one at a time.</p:text></p:cm></p:cmLst>')
zout.close(); zin.close(); tmp.unlink()

# ---------- sample.docx ----------
d = Document(); d.add_heading('Workplace Safety Basics', 0)
d.add_paragraph('This guide explains how everyone keeps the workplace safe. Safety is a shared responsibility and should never be ignored.')
d.add_heading('Fire safety', 1)
for x in ['Know where the nearest fire exit is located', 'Never block fire doors with boxes or furniture', 'Learn the sound of the fire alarm test each week']: d.add_paragraph(x, style='List Bullet')
d.add_heading('Key terms', 1)
for x in ['Hazard: anything with the potential to cause harm', 'Risk: the chance that a hazard will cause harm', 'Near miss: an event that could have caused injury but did not']: d.add_paragraph(x, style='List Bullet')
d.add_heading('Reporting an accident', 1)
for x in ['Make the area safe', 'Get first aid help', 'Record the accident in the log book', 'Tell your manager the same day']: d.add_paragraph(x, style='List Number')
d.add_picture(str(img))
d.add_heading('PPE requirements', 2)
tb = d.add_table(rows=3, cols=2)
for r, row in enumerate([['Area', 'Equipment'], ['Warehouse', 'Safety boots and hi-vis vest'], ['Lab', 'Goggles and gloves']]):
    for c, v in enumerate(row): tb.cell(r, c).text = v
para = [x for x in d.paragraphs if x.text.startswith('Make the area safe')][0]
d.add_comment(para.runs, text='Check this order with the safety officer.', author='Reviewer')
d.save(HERE / 'sample.docx')

# ---------- xss.pptx: markup in slide text must show as text ----------
p = Presentation()
bul2 = p.slides.add_slide(p.slide_layouts[1])
bul2.shapes.title.text = '<img src=x onerror="window.__xss=1">Title'
bul2.placeholders[1].text_frame.text = '<script>window.__xss=2</script> first point'
bul2.placeholders[1].text_frame.add_paragraph().text = 'Second point with <b onmouseover="window.__xss=3">markup</b>'
p.save(HERE / 'xss.pptx')
img.unlink()
print('fixtures written to', HERE)
