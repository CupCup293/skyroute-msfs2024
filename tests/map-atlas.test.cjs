'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const Atlas=require('../app/map-atlas.js');

test('offline terrain tiles cover both sides of the antimeridian and use a 2:1 raster',()=>{
  const tiles=Atlas.tiles({lat:0,lon:179,zoom:2},500,250);
  assert.equal(tiles.length,2);
  assert.ok(Math.abs((tiles[0].x+tiles[0].w)-tiles[1].x)<1e-8);
  assert.equal(tiles[0].w/tiles[0].h,2);
  assert.ok(tiles[0].x<=0&&tiles[1].x+tiles[1].w>=500);
  assert.deepEqual(Atlas.tiles({lat:0,lon:0,zoom:0},500,250),[]);
});

test('terrain loads a local asset and requests a redraw once',()=>{
  let src, pending, redraw=0;
  const host={SkyTerrainData:{src:'data:image/jpeg;base64,ABCD'},Image:class {
    constructor(){pending=this;}
    set src(value){src=value;}
  }};
  const layer=Atlas.terrain(host,()=>redraw++);
  const calls=[];
  const ctx={save(){},restore(){},fillRect(){},drawImage(...args){calls.push(args);}};
  const state={lat:36,lon:50,zoom:50};
  assert.equal(layer.draw(ctx,state,900,450),false);
  assert.equal(src,host.SkyTerrainData.src);
  pending.naturalWidth=2048;pending.naturalHeight=1024;pending.onload();
  assert.equal(redraw,1);
  assert.equal(layer.draw(ctx,state,900,450),true);
  assert.equal(calls.length,1);
  assert.equal(calls[0].length,9);
  assert.ok(calls[0][3]<2048&&calls[0][4]<1024);
});

test('diagram keeps north up, wraps airport on the date line and skips junk strips',()=>{
  const airport={lat:54,lon:179.999};
  const runways=[[54.1,179.998,53.9,-179.999,'18','36',45],
    [54,179.997,54,-179.998,'09','27',30],
    [54,1,100,2,'X','Y',30]];
  const diagram=Atlas.diagramGeometry(airport,runways,240,125);
  assert.equal(diagram.lines.length,2);
  assert.ok(diagram.lines[0].a[1]<diagram.lines[0].b[1]);
  assert.ok(Math.abs(diagram.lines[0].a[0]-diagram.lines[0].b[0])<4);
  assert.ok(diagram.lines[1].a[0]<diagram.lines[1].b[0]);
  assert.equal(Atlas.diagramGeometry(airport,[],240,125),null);
});

test('bundled relief is an offline JPEG rather than a remote resource',()=>{
  require('../data/terrain.js');
  const match=globalThis.SkyTerrainData.src.match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/);
  assert.ok(match);
  const bytes=Buffer.from(match[1],'base64');
  assert.ok(bytes.length>10000&&bytes.length<300000);
  assert.equal(bytes.readUInt16BE(0),0xffd8);
  assert.equal(bytes.readUInt16BE(bytes.length-2),0xffd9);
});
