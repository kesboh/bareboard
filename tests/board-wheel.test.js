import test from 'node:test';
import assert from 'node:assert/strict';
import {boardWheel} from '../src/board-wheel.js';

const event=(deltaY,timeStamp,options)=>({deltaY,timeStamp,deltaMode:0,...options});

test('the five Wayland packets for a single notch produce just one zoom step',()=>{
  for(const direction of [1,-1]) {
    const wheel=boardWheel();
    const recorded=[[.4,0],[.2,34],[16/120,34],[32/120,57],[16/120,90]];
    assert.deepEqual(recorded.map(([dy,t])=>wheel.delta(event(direction*84*dy,t))),[0,direction*84,0,0,0]);
    assert.equal(wheel.delta(event(-direction*84,150)),-direction*84);
  }
});

test('fractional travel carries across notches, reverses, and resets on idle or leave',()=>{
  const wheel=boardWheel();
  const move=(dy,t)=>wheel.delta(event(dy,t));
  assert.deepEqual([21,21,21,21,21,21,21,21].map((y,i)=>move(y,i*10)),[0,84,0,0,0,84,0,0]);
  assert.equal(move(-30,100),0);
  assert.equal(move(-30,125),-84);
  assert.equal(move(30,140),84);
  assert.equal(move(-30,500),0);
  wheel.reset();
  assert.equal(move(-30,520),0);
});

test('standard ticks, coalesced wheel events, line and page units respond immediately',()=>{
  const wheel=boardWheel();
  for(const dy of [84,100,120]) assert.equal(wheel.delta(event(dy,0)),84);
  assert.equal(wheel.delta(event(-200,40)),-168);
  assert.equal(wheel.delta(event(-3,90,{deltaMode:1})),-84);
  assert.equal(wheel.delta(event(1,110,{deltaMode:2})),84);
});

test('pinch, precision gestures and native wheel input retain continuous zoom',()=>{
  const wheel=boardWheel();
  assert.equal(wheel.delta(event(5,0,{ctrlKey:true})),5);
  assert.equal(wheel.delta(event(2,10)),2);
  assert.equal(wheel.delta(event(18,20)),18);
  assert.equal(wheel.delta(event(13,400,{deltaX:2})),13);
  assert.equal(wheel.delta(event(-84,450),true),-84);
  assert.equal(wheel.delta(event(12,480),true),12);
  assert.equal(wheel.delta(event(120,500),true),90);
});

test('line-based wheel packets accumulate and smaller full pixel ticks stay responsive',()=>{
  const wheel=boardWheel();
  const line=(v,i)=>wheel.delta(event(v,i*15,{deltaMode:1}));
  assert.deepEqual([1.2,.6,.4,.8,.4].map(line),[0,84,0,0,0]);
  wheel.reset();
  assert.deepEqual([.4,.2,.13,.27,.13].map(line),[0,84,0,0,0]);
  for(let i=0;i<4;i++) assert.equal(wheel.delta(event(53,i*30,{wheelDeltaY:-120})),84);
});
