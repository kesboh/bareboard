import {emptyBounds, featureBounds, overlaps, union} from './model.js';

const covers=(a,b)=>a[0]<=b[0]&&a[1]<=b[1]&&a[2]>=b[2]&&a[3]>=b[3];

// Bin by centre, but track the full extent in each bin. Every feature is stored
// once, including long traces and regions that cross cell boundaries.
export class SpatialIndex {
  constructor(features,bounds,eager=true,boundsOf=featureBounds) {
    this.features=features;
    this.bounds=bounds;
    this.boundsOf=boundsOf;
    if(eager) for(const _ of this.build()) { /* Run to completion. */ }
  }
  *build() {
    const {features,bounds}=this;
    const size=Math.min(64,Math.ceil(Math.sqrt(features.length/24)));
    const width=Math.max(bounds[2]-bounds[0],.000001),height=Math.max(bounds[3]-bounds[1],.000001);
    const bins=new Array(size*size);
    // A pour or long trace should not make its cell a candidate for every query.
    const wide=[];
    for(let i=0;i<features.length;i++) {
      if((i&127)===127) yield;
      const b=this.boundsOf(features[i]);
      if(!b.every(Number.isFinite)) continue;
      if(b[2]-b[0]>2*width/size||b[3]-b[1]>2*height/size) {wide.push(i);continue;}
      const x=Math.min(size-1,Math.floor((((b[0]-bounds[0])+(b[2]-bounds[0]))/2)/width*size));
      const y=Math.min(size-1,Math.floor((((b[1]-bounds[1])+(b[3]-bounds[1]))/2)/height*size));
      const j=y*size+x,bin=bins[j]??={bounds:emptyBounds(),indices:[]};
      union(bin.bounds,b);bin.indices.push(i);
    }
    this.bins=bins.filter(Boolean);this.wide=wide;
  }
  query(clip) {
    if(covers(clip,this.bounds)) return null; // All features; use the original array.
    const result=[];
    if(!overlaps(this.bounds,clip)) return result;
    const add=i=>{if(overlaps(this.boundsOf(this.features[i]),clip)) result.push(i);};
    for(const bin of this.bins) if(overlaps(bin.bounds,clip)) {
      if(covers(clip,bin.bounds)) for(const i of bin.indices) result.push(i);
      else for(const i of bin.indices) add(i);
    }
    for(const i of this.wide) add(i);
    // Clear Gerber features have to paint in file order, even across bins.
    return result.sort((a,b)=>a-b);
  }
}
