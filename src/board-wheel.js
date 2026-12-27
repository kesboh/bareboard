// Keep the same zoom per notch as the GTK shell. A single high-resolution
// wheel notch can arrive as several events spanning multiple animation frames.
const notch=84;
const continuous=dy=>Math.max(-90,Math.min(90,dy));
const round=value=>Math.sign(value)*Math.round(Math.abs(value));

export function boardWheel() {
  let travel,emitted,last,mode,smooth,lines;
  function reset() {
    travel=emitted=0;
    last=mode=undefined;
    smooth=false;
    lines=0;
  }
  reset();
  function delta(event,native=false) {
    const {deltaMode,deltaY,deltaX,ctrlKey,timeStamp}=event;
    if(!deltaY&&!deltaX) return 0;
    // GTK already counts notches and passes touchpad events through. Leave
    // native input and browser pinch gestures on the original continuous path.
    if(native||ctrlKey) {
      reset();
      return continuous(deltaY);
    }
    if(deltaMode!==mode||timeStamp-last>300) reset();
    // Browsers don't expose a device type. Keep a fine or diagonal pixel
    // gesture continuous, including the faster events later in the gesture.
    if(deltaMode===0&&(deltaX||last===undefined&&Math.abs(deltaY)<5)) smooth=true;
    last=timeStamp;
    mode=deltaMode;
    if(smooth) return continuous(deltaY);
    if(!deltaY) return 0;
    const size=Math.abs(deltaY);
    if(deltaMode===2) return Math.sign(deltaY)*notch;
    if(deltaMode===1) {
      // Line scrolling can report whole clicks or fractions of the
      // configured line count. Keep the same units throughout a burst.
      if(!lines) lines=Number.isInteger(size)?size:size>1?3:1;
      travel+=deltaY/lines;
    } else {
      // Full-sized ticks are commonly 84, 100 or 120 CSS pixels. Some
      // browsers also expose a 120-unit detent at a smaller pixel scale.
      if(size>=notch) return round(deltaY/100)*notch;
      if(size>notch/2&&!travel&&Math.abs(event.wheelDeltaY)===120) return Math.sign(deltaY)*notch;
      travel+=deltaY/notch;
    }
    const target=round(travel);
    const steps=target-emitted;
    emitted=target;
    return steps?steps*notch:0;
  }
  return {delta,reset};
}
