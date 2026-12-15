import {writeFile} from 'node:fs/promises';
import {capture} from './qualification-fixture.mjs';
if(!process.argv[2])throw new Error('OUTPUT_PATH_REQUIRED');
await writeFile(process.argv[2],JSON.stringify(capture,null,2)+'\n',{flag:'wx'});
