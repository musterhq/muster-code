"""Bounded, read-only text extraction worker. No macros, remote links or formula evaluation."""
import io
import re
import subprocess
import sys
import zipfile

def photo(data):
    from PIL import Image
    with Image.open(io.BytesIO(data),formats=["PNG","JPEG","WEBP"]) as image:
        if image.width * image.height > 16_000_000:
            raise ValueError
        image.thumbnail((2200,2200))
        normal=io.BytesIO()
        image.convert("RGB").save(normal,format="PNG")
    return subprocess.run(["tesseract","stdin","stdout"],input=normal.getvalue(),capture_output=True,
                          timeout=10,check=True).stdout.decode()


def extract(ext,data):
    if ext in (".png",".jpeg",".jpg",".webp"):
        return photo(data)
    if ext==".pdf":
        import pypdfium2 as pdf
        with pdf.PdfDocument(data) as document:
            result=[]
            for i in range(min(12,len(document))):
                page=document[i]
                text=page.get_textpage().get_text_bounded()[:4000]
                result.append(f"Page {i+1}\n{text}" if text.strip() else "")
                if sum(map(len,result))>=4000:break
            return "\n".join(result)
    from lxml import etree
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        if len(archive.infolist())>1600 or sum(f.file_size for f in archive.infolist())>24_000_000:
            raise ValueError
        def xml(path):
            return etree.fromstring(archive.read(path),parser=etree.XMLParser(resolve_entities=False,no_network=True))
        def text(node):
            return "".join(node.itertext())
        if ext==".docx":
            return "\n".join(text(p) for p in xml("word/document.xml").iterfind(".//{*}p"))
        if ext==".pptx":
            slides=[p for p in archive.namelist() if re.fullmatch(r"ppt/slides/slide[0-9]+\.xml",p)]
            return "\n".join(text(p) for s in sorted(slides,key=len) for p in xml(s).iterfind(".//{*}p"))
        if ext==".xlsx":
            shared=[text(s) for s in xml("xl/sharedStrings.xml")] if "xl/sharedStrings.xml" in archive.namelist() else []
            result=[]
            for name in sorted(archive.namelist()):
                if not re.fullmatch(r"xl/worksheets/sheet[0-9]+\.xml",name):continue
                for cell in xml(name).iterfind(".//{*}c"):
                    if cell.find("{*}f") is not None:continue
                    value=text(cell)
                    if cell.get("t")=="s":value=shared[int(value)]
                    if value:result.append(f"{name.rsplit('/',1)[1]} {cell.get('r')} {value}")
                    if len(result)>=400:return "\n".join(result)
            return "\n".join(result)
    raise ValueError


if __name__=="__main__":
    if sys.platform!="win32":
        import resource
        resource.setrlimit(resource.RLIMIT_CPU,(10,10))
    print(extract(sys.argv[1],sys.stdin.buffer.read(5*1024*1024+1))[:4000])
