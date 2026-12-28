// Board coordinates, stored measurements and data exports stay in mm.
export const unitScale=unit=>unit==='mil'?0.0254:unit==='in'?25.4:1;
export function coordinate(mm,unit,precision=3) {
  if(!Number.isFinite(mm)) return '—';
  const text=(mm/unitScale(unit)).toFixed(precision+(unit==='in'?1:0));
  return +text===0?text.replace('-',''):text;
}
export function dimension(mm,unit='mm',precision=3,compact=false) {
  const value=coordinate(mm,unit,precision);
  return (compact&&value!=='—'?Number(value):value)+' '+unit;
}
