import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const source=readFileSync('app/hifz/components/ReaderScreen.tsx','utf8')
const block=source.slice(source.indexOf('if (s !== currentSegmentSurahRef.current) {'),source.indexOf('const lastLocked = lastLockedAyahRef.current;',source.indexOf('if (s !== currentSegmentSurahRef.current) {')))
assert.ok(block.includes("restartTake('surah-boundary')"))
const guard=new Function('s','currentSegmentSurahRef','containerRef','restartTake',block)
function moves(active,start,rects) {
 let moved=false
 const view={getBoundingClientRect:()=>({top:85,bottom:720}),querySelectorAll:selector=>{
 assert.equal(selector,'[data-verse-key^="'+active+':"]')
 return rects.map(([top,bottom])=>({getBoundingClientRect:()=>({top,bottom,height:bottom-top})}))
 }}
 guard(start,{current:active},{current:view},()=>{moved=true})
 return moved
}
test('page 564 keeps 68:1 when 67:27 remains above it',()=>{
 assert.equal(moves(68,67,[[760,800],[470,515]]),false)
 assert.equal(moves(68,67,[[716,760]]),false)
})
test('moving fully back still restarts, forward moves are not blocked',()=>{
 assert.equal(moves(68,67,[[725,780],[100,100]]),true)
 assert.equal(moves(68,67,[]),true)
 assert.equal(moves(68,69,[[310,365]]),true)
 assert.equal(moves(68,68,[]),false)
})
test('mixed pages and one-page direction guard',()=>{
 for(let n=2;n<=114;n++)assert.equal(moves(n,n-1,[[200,230]]),false)
 assert.ok(source.includes('marginInlineStart: mushafBox.offsetX'))
})
