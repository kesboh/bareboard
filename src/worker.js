import {importBoard} from './importer.js';
import {summarizeBoard} from './board-details.js';
import {renderHandler} from './render-handler.js';
self.onmessage=async ({data})=>{
  try {
    const board=await importBoard(data.files,data.drillOverrides);
    for(const step of board.boards) step.summary=summarizeBoard(step.layers);
    self.onmessage=renderHandler(board.boards);
    // EDA records are only needed for inspection on the UI side.
    self.postMessage({board},board.boards.filter(step=>step.eda).map(step=>step.eda.buffer));
  }
  catch(error) { self.postMessage({error:error.message}); }
};
