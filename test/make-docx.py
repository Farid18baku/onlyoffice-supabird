# Writes a small .docx with two paragraphs, a long one and a picture, for the editor tests. Standard library only.
import sys, zipfile, struct, zlib

def png(w, h, rgb):
    raw = b"".join(b"\x00" + bytes(rgb) * w for _ in range(h))
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")

para = lambda t: f'<w:p><w:r><w:t xml:space="preserve">{t}</w:t></w:r></w:p>'
drawing = ('<w:p><w:r><w:drawing><wp:inline><wp:extent cx="1905000" cy="952500"/><wp:docPr id="1" name="Picture 1"/>'
  '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>'
  '<pic:nvPicPr><pic:cNvPr id="1" name="p.png"/><pic:cNvPicPr/></pic:nvPicPr>'
  '<pic:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
  '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1905000" cy="952500"/></a:xfrm><a:prstGeom prst="rect"/></pic:spPr>'
  '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>')
body = (para("We shipped our spring update today.")
  + para("It makes planning a week of posts much faster, and the calendar now shows every network side by side.")
  + drawing
  + para("Try it and tell us what you think: https://supabird.io"))
# `captures` as a second argument writes the document used for the marketplace images instead: text only.
if sys.argv[2:] == ["captures"]:
    spaced = lambda t, size: (f'<w:p><w:pPr><w:spacing w:after="240"/></w:pPr><w:r><w:rPr>{"<w:b/>" if size > 24 else ""}'
      f'<w:sz w:val="{size}"/><w:lang w:val="en-GB"/></w:rPr><w:t>{t}</w:t></w:r></w:p>')
    body = spaced("Spring launch notes", 36) + "".join(spaced(t, 24) for t in (
      "Spring launch is live. Here are the four new designs we made this season, and the story behind each one.",
      "We started this collection in January with one rule: every design had to work in print and on a phone screen. That rule killed half of our first sketches, and the ones that survived are better for it.",
      "The first design came from a photo of a market stall in Lisbon. We kept the colours and threw away everything else. The second took eleven versions before the type sat right. The third was finished in a single afternoon, which still annoys us a little.",
      "The fourth one is our favourite. It began as a mistake in the print shop, when two layers were swapped by accident. We liked the wrong version more than the right one, so we kept it."))
ns = ('xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"')
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
P = "http://schemas.openxmlformats.org/package/2006/relationships"
with zipfile.ZipFile(sys.argv[1], "w") as z:
    z.writestr("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    z.writestr("_rels/.rels", f'<?xml version="1.0"?><Relationships xmlns="{P}"><Relationship Id="rId1" Type="{R}/officeDocument" Target="word/document.xml"/></Relationships>')
    z.writestr("word/_rels/document.xml.rels", f'<?xml version="1.0"?><Relationships xmlns="{P}"><Relationship Id="rId1" Type="{R}/image" Target="media/p.png"/></Relationships>')
    z.writestr("word/media/p.png", png(200, 100, (242, 91, 30)))
    z.writestr("word/document.xml", f'<?xml version="1.0"?><w:document {ns}><w:body>{body}</w:body></w:document>')
