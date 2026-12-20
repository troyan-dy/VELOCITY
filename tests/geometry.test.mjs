import test from 'node:test'
import assert from 'node:assert/strict'
import { contact, slabs } from '../src/course.ts'
import { makeStones } from '../src/render/stone.ts'

test('all suspended mesh vertices clear the flight envelope and submerged stones are solid', () => {
  const scenery = makeStones({})
  const ranges = new Map(slabs.map(rock=>[rock.seed,{min:Infinity,max:-Infinity}]))
  for(const sector of scenery.children) {
    const {position,detail} = sector.geometry.attributes
    for(let i=0;i<position.count;++i) {
      const r = ranges.get(detail.getY(i)), y = position.getY(i)
      r.min=Math.min(y,r.min)
      r.max=Math.max(y,r.max)
    }
  }
  for(const rock of slabs) {
    const r=ranges.get(rock.seed)
    assert.ok(isFinite(r.min)&&isFinite(r.max))
    if (rock.y>0) {
      assert.ok(r.min>10,'low suspended edge on stone '+rock.seed)
    } else {
      assert.ok(r.min<0 && r.max>4)
      assert.ok(contact(rock.x,rock.z),'missing collision for stone '+rock.seed)
    }
  }
})
