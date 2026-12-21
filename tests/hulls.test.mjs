import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { Airframe } from '../src/render/hull.ts'
import { airframes, design } from '../src/render/variants.ts'

const ids = ['vector','swift','titan']
const ships = Object.fromEntries(ids.map(id=>[id,new Airframe({},id)]))

// World-space vertices of the given meshes with their material family.
function points(ship, meshes = ship.children) {
  ship.updateMatrixWorld(true)
  const list = [], v = new T.Vector3()
  for (const mesh of meshes) {
    const {position,finishInfo} = mesh.geometry.attributes
    for (let i=0;i<position.count;++i) {
      v.fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld)
      list.push({x:v.x,y:v.y,z:v.z,family:Math.round(finishInfo.getX(i))})
    }
  }
  return list
}
const cloud = Object.fromEntries(ids.map(id=>[id,points(ships[id])]))

function range(list, f) {
  let min = Infinity, max = -Infinity
  for (const p of list) {
    const v = f(p)
    if (v<min) min = v
    if (v>max) max = v
  }
  return [min,max]
}

function elevons(ship) {
  return ship.children.filter(mesh=>mesh.position.lengthSq()>0)
}

// Largest distance from any vertex to the nearest mirror image across x=0.
function asymmetry(list) {
  const cell = .02, grid = new Map()
  const key = (i,j,k)=>`${i},${j},${k}`
  for (const p of list) {
    const k = key(Math.floor(p.x/cell),Math.floor(p.y/cell),Math.floor(p.z/cell))
    if (!grid.has(k)) grid.set(k,[])
    grid.get(k).push(p)
  }
  let worst = 0
  for (const p of list) {
    let best = Infinity
    const x = Math.floor(-p.x/cell), y = Math.floor(p.y/cell), z = Math.floor(p.z/cell)
    for (let i=-1;i<=1;++i) for (let j=-1;j<=1;++j) for (let k=-1;k<=1;++k) {
      for (const q of grid.get(key(x+i,y+j,z+k)) ?? [])
        best = Math.min(best,Math.hypot(q.x+p.x,q.y-p.y,q.z-p.z))
    }
    worst = Math.max(worst,best)
  }
  return worst
}

// Cells of a 4 cm grid covered by the top view of every triangle.
function footprint(ship, cell = .04) {
  ship.updateMatrixWorld(true)
  const covered = new Set(), p = [new T.Vector3(),new T.Vector3(),new T.Vector3()]
  const cross = (a,b,x,z)=>(b.x-a.x)*(z-a.z)-(x-a.x)*(b.z-a.z)
  for (const mesh of ship.children) {
    const position = mesh.geometry.attributes.position, index = mesh.geometry.index.array
    for (let t=0;t<index.length;t+=3) {
      for (let k=0;k<3;++k) p[k].fromBufferAttribute(position,index[t+k]).applyMatrix4(mesh.matrixWorld)
      const [a,b,c] = p
      const area = cross(a,b,c.x,c.z)
      if (Math.abs(area)<1e-12) continue
      const i0 = Math.floor(Math.min(a.x,b.x,c.x)/cell), i1 = Math.floor(Math.max(a.x,b.x,c.x)/cell)
      const j0 = Math.floor(Math.min(a.z,b.z,c.z)/cell), j1 = Math.floor(Math.max(a.z,b.z,c.z)/cell)
      for (let i=i0;i<=i1;++i) for (let j=j0;j<=j1;++j) {
        const x = (i+.5)*cell, z = (j+.5)*cell
        if (cross(b,c,x,z)/area>=0 && cross(c,a,x,z)/area>=0 && cross(a,b,x,z)/area>=0)
          covered.add(`${i},${j}`)
      }
    }
  }
  return covered
}

function difference(a, b, cell = .04) {
  let n = 0
  for (const k of a) if (!b.has(k)) ++n
  for (const k of b) if (!a.has(k)) ++n
  return n*cell*cell
}

test('airframe table offers the original and two new gliders', () => {
  assert.deepEqual(airframes,ids)
  assert.equal(design().id,'vector')
  assert.ok(design('swift').winglets)
  assert.ok(design('titan').fins)
  assert.throws(()=>new Airframe({},'falcon'),RangeError)
  for (const id of ids) assert.equal(ships[id].variant,id)
})

test('the default airframe is the original Vector', () => {
  const plain = new Airframe({})
  assert.equal(plain.variant,'vector')
  assert.equal(plain.children.length,ships.vector.children.length)
  plain.children.forEach((mesh,i)=>{
    const other = ships.vector.children[i].geometry.attributes
    assert.deepEqual(mesh.geometry.attributes.position.array,other.position.array)
    assert.deepEqual(mesh.geometry.attributes.enamel.array,other.enamel.array)
  })
  assert.ok(!cloud.vector.some(p=>p.family===6))
  const [,span] = range(cloud.vector,p=>Math.abs(p.x))
  assert.ok(Math.abs(span-3.398)<.005)
})

test('airframes are finite, mirror symmetric and inside the shared envelope', () => {
  const [vFront] = range(cloud.vector,p=>p.z)
  const [vLow] = range(cloud.vector,p=>p.y)
  const [vTipLow] = range(cloud.vector.filter(p=>Math.abs(p.x)>2),p=>p.y)
  for (const id of ids) {
    const list = cloud[id], ship = ships[id]
    assert.ok(list.every(p=>Number.isFinite(p.x+p.y+p.z)),id)
    assert.ok(asymmetry(list)<1e-4,'asymmetric silhouette on '+id)
    const [,span] = range(list,p=>Math.abs(p.x))
    const [front,back] = range(list,p=>p.z)
    const [low] = range(list,p=>p.y)
    const [tipLow] = range(list.filter(p=>Math.abs(p.x)>2),p=>p.y)
    assert.ok(span<=3.4,id+' span '+span)
    assert.ok(front>=vFront-1e-9 && back<=3.36,id+' length')
    assert.ok(low>=vLow-1e-9,id+' belly')
    assert.ok(tipLow>=vTipLow-1e-9,id+' wing droops below the original')
    assert.equal(ship.children.length,3)
    assert.ok(ship.children.every(m=>m.material===ship.children[0].material))
    assert.ok(points(ship,elevons(ship)).some(p=>p.family===4),id+' brake lights')
  }
  for (const id of ['swift','titan']) assert.ok(cloud[id].some(p=>p.family===6),id+' lamps')
})

test('the three planforms are materially different from above', () => {
  const area = Object.fromEntries(ids.map(id=>[id,footprint(ships[id])]))
  for (const [a,b] of [['vector','swift'],['vector','titan'],['swift','titan']]) {
    const d = difference(area[a],area[b])
    assert.ok(d>.4,`${a} and ${b} differ by only ${d.toFixed(3)} m²`)
  }
})

test('swift carries blade winglets and titan twin fins', () => {
  const top = (id,f)=>range(cloud[id].filter(f),p=>p.y)[1]
  const tips = p=>Math.abs(p.x)>3.1
  assert.ok(top('swift',tips)>top('vector',tips)+.35)
  const right = p=>p.x>.5 && p.x<1.7 && p.z>1
  const left = p=>p.x<-.5 && p.x>-1.7 && p.z>1
  for (const side of [left,right]) {
    assert.ok(top('titan',side)>top('vector',side)+.65)
    assert.ok(top('swift',side)<top('vector',side)+.05)
  }
})

test('elevons deflect together under brake and differentially in a roll', () => {
  const rest = new T.Quaternion()
  for (const id of ids) {
    const ship = new Airframe({},id), parts = elevons(ship)
    assert.equal(parts.length,2)
    ship.update({brake:0,rate:0,bank:0})
    for (const part of parts) assert.ok(rest.angleTo(part.quaternion)<1e-9)
    ship.update({brake:1,rate:0,bank:0})
    for (const part of parts) assert.ok(Math.abs(rest.angleTo(part.quaternion)-.584)<1e-6)
    assert.ok(asymmetry(points(ship,parts))<1e-4,id+' brake is asymmetric')
    assert.equal(ship.children[0].material.uniforms.braking.value,1)
    ship.update({brake:0,rate:1,bank:0})
    assert.ok(asymmetry(points(ship,parts))>.005,id+' roll is not differential')
  }
})

test('inset lamps float clear of the skin beneath them', () => {
  for (const id of ['swift','titan']) {
    const lamps = cloud[id].filter(p=>p.family===6)
    const rest = cloud[id].filter(p=>p.family!==6)
    let nearest = Infinity
    for (const p of lamps) for (const q of rest)
      nearest = Math.min(nearest,Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z))
    assert.ok(nearest>.002,`${id} lamp is ${nearest} m from the skin`)
  }
})
