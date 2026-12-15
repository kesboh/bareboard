import {importBoard} from './importer.js';
import {summarizeBoard} from './board-details.js';
import {renderHandler} from './render-handler.js';
self.onmessage=async ({data})=>{
  try {
    const board=await importBoard(data.files);
    for(const step of board.boards) step.summary=summarizeBoard(step.layers);
    self.onmessage=renderHandler(board.boards);
    self.postMessage({board});
  }
  catch(error) { self.postMessage({error:error.message}); }
};
