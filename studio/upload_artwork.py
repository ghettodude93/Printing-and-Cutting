"""Compose a user-uploaded illustration with the card's current text, naming and appearance controls."""
import copy,json,shutil,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parent.parent
sys.path.insert(0,str(ROOT))
request_path=Path(sys.argv[1]).resolve();directory=request_path.parent
request=json.loads(request_path.read_text(encoding='utf-8'));upload=request['uploaded_art']
card=copy.deepcopy(request['current_base']);base_dir=Path(request['current_base_dir']).resolve()
library=Path(request['library_root']).resolve()
faces=card.get('faces',[card])
if len(faces)!=len(upload['files']):raise ValueError(f'This card has {len(faces)} illustrated face(s); upload one image for each.')
for i,(face,item) in enumerate(zip(faces,upload['files'])):
    art=Path(item['path']).resolve(strict=True)
    if not art.is_relative_to(directory):raise ValueError('Uploaded artwork must be saved in this version directory.')
    face['art']=art.name
    # The old prompt and focus point described the previous illustration, not this one.
    for key in ('art_prompt','art_focus','art_credit'):face.pop(key,None)
    source=face.setdefault('source',{})
    snapshot=source.get('snapshot')
    if isinstance(snapshot,str):
        candidate=(base_dir/snapshot).resolve()
        if candidate.is_file() and (candidate.is_relative_to(ROOT) or candidate.is_relative_to(library)):
            dest=directory/('source-snapshot-'+str(i)+candidate.suffix);shutil.copyfile(candidate,dest);source['snapshot']=dest.name
        else:source.pop('snapshot',None)
    source['art_provenance']={'provider':'user-upload','original_filename':item['original_name'],'source_file':Path(item['original_path']).name,
        'source_sha256':item['original_sha256'],'prepared_file':art.name,'image_sha256':item['sha256'],'native_dimensions':item['native_dimensions'],
        'prepared_dimensions':item['prepared_dimensions'],'upscaled':item['upscaled'],'scale_factor':item['scale_factor'],'method':item['method'],'uploaded_at':upload['uploaded_at']}
(directory/'upload.json').write_text(json.dumps(upload,indent=2))
manifest=directory/'manifest.json';manifest.write_text(json.dumps({'cards':[card]},indent=2))
from studio.verify_result import main
sys.argv=[str(ROOT/'studio/verify_result.py'),str(manifest),str(directory)]
main()
