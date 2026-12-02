"""Prepare user-uploaded artwork for print composition without inventing native resolution.

Usage: prepare_upload.py SOURCE [SOURCE...]. Each SOURCE ``name.source.ext`` gets a sibling ``name.png``
when it needs orientation or upscaling; otherwise the original bytes are used directly.
"""
import hashlib,json,math,sys
from pathlib import Path
from PIL import Image,ImageOps
MIN_W,MIN_H=1500,2100  # The largest (borderless) art window at the renderer's base resolution.
MAX_PIXELS=80_000_000
Image.MAX_IMAGE_PIXELS=MAX_PIXELS
def sha(path):return hashlib.sha256(Path(path).read_bytes()).hexdigest()
results=[]
for arg in sys.argv[1:]:
    source=Path(arg).resolve(strict=True)
    with Image.open(source) as original:
        original.verify()
    with Image.open(source) as original:
        if original.width*original.height>MAX_PIXELS:raise ValueError(f'{source.name} exceeds the {MAX_PIXELS//1_000_000} megapixel limit.')
        native=original.size
        if min(native)<256:raise ValueError(f'Artwork is too small ({native[0]}×{native[1]} px); use an image at least 256 px on each side.')
        oriented=ImageOps.exif_transpose(original)
        rotated=oriented.size!=native or original.getexif().get(0x0112,1)!=1
        size=oriented.size;scale=max(1,MIN_W/size[0],MIN_H/size[1])
        if scale>1 or rotated:
            image=oriented.convert('RGB') if oriented.mode not in ('RGB','RGBA') else oriented
            if scale>1:image=image.resize((math.ceil(size[0]*scale),math.ceil(size[1]*scale)),Image.Resampling.LANCZOS)
            target=source.with_name(source.name.split('.source.')[0]+'.png');image.save(target,dpi=(600,600));prepared=image.size
        else:target,prepared=source,size
    results.append({'source':str(source),'prepared':str(target),'native_dimensions':list(native),'prepared_dimensions':list(prepared),
        'upscaled':scale>1,'scale_factor':round(scale,4),'method':'Lanczos resampling; original upload retained' if scale>1 else 'original upload used unchanged',
        'source_sha256':sha(source),'prepared_sha256':sha(target)})
print(json.dumps(results))
