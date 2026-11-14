import {importBoard} from './importer.js';
import {summarizeBoard} from './board-details.js';
self.onmessage=async ({data})=>{
  try {
    const board=await importBoard(data.files);
    for(const step of board.boards) step.summary=summarizeBoard(step.layers);
    self.postMessage({board});
  }
  catch(error) { self.postMessage({error:error.message}); }
};
