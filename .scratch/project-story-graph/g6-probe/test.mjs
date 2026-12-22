import {chromium} from 'playwright'
const b=await chromium.launch()
try{
const p=await b.newPage(),c=await p.context().newCDPSession(p)
p.on('pageerror',e=>console.log('error',String(e).slice(0,120)))
const files=[]
await p.route('**/*',r=>{const u=new URL(r.request().url());if(u.hostname!=='probe.test')return r.abort();files.push(u.pathname);return r.fulfill({path:'dist'+u.pathname})})
await p.goto('http://probe.test/index.html')
const ev=(s)=>p.evaluate(s)
async function mount(){await ev('mount()');await p.waitForFunction('!!window.run')}
async function destroy(){await ev('unmount()');await p.waitForFunction('!window.run')}
async function mem(){await c.send('HeapProfiler.collectGarbage');return [(await c.send('Runtime.getHeapUsage')).usedSize,await c.send('Memory.getDOMCounters'),await p.locator('canvas').count()]}
console.log(b.version(),files)
await mount();console.log(files)
for(const [width,height] of [[1280,800],[390,844],[320,640],[375,812],[430,932],[768,1024],[1024,768],[1366,768],[1440,900],[1920,1080]])for(const en of [0,1])for(const dark of [0,1]){
await p.setViewportSize({width,height})
const result=await ev('run(12,20,'+en+','+dark+')')
const [x,y]=await ev("pos('p0')")
await p.mouse.click(x,y)
const name=await p.locator('output').textContent()
if((width===1280||width===390)&&!en&&!dark){
const [u,v]=await ev("pos('p1')"),d=Math.hypot(x-u,y-v),found=new Set()
for(let i=-80;i<=80;i+=2){
await p.mouse.click((x+u)/2+i*(y-v)/d,(y+v)/2-i*(x-u)/d)
found.add(await p.locator('output').textContent())
}
console.log('edge hits',[...found])
}
await p.locator('button').nth(1).focus();await p.keyboard.press('Enter')
const key=await p.locator('output').textContent()
if((width===1280||width===390)&&!en&&!dark)await p.screenshot({path:'screen'+width+'.png'})
const f=await ev('filter()')
const update=await ev('expand(false)')
if(!result[1]||!name.startsWith('p0 ')||!key.startsWith('r1 ')||f.join()!= 'hidden,visible'||update[0]>0.1||update[1]!==0||update[3]!==13||update[4]!==21) console.log('FAIL',width,name,key,f,update)
console.log(width,en,dark,result,name,key,update)
if(!dark&&!en&&width===1280){
await p.mouse.move(75,60);await p.mouse.down();await p.mouse.move(118,97,{steps:6});await p.mouse.up();await p.waitForTimeout(300)
const start=await ev("pos('p0')")
await p.mouse.wheel(0,240);await p.waitForTimeout(500)
console.log('drag zoom fit',x,y,start,await ev("pos('p0')"));await ev('fit()');console.log('fit',await ev("pos('p0')"))
}
}
await p.setViewportSize({width:1280,height:800})
for(const [n,m] of [[12,20],[30,60],[100,300],[300,1000]])for(let k=0;k<3;k++){
const res=await ev('run('+n+','+m+')')
console.log('bench',JSON.stringify([n,k,...res,...await ev('expand('+(k===0)+')')]))
}
await destroy()
for(let j=0;j<3;j++){
for(let i=0;i<6;i++){await mount();await ev('run(12,20)');await destroy()}
console.log('heap',j,await mem())
for(const expression of ['window','document']){
const {result}=await c.send('Runtime.evaluate',{expression})
const {listeners}=await c.send('DOMDebugger.getEventListeners',{objectId:result.objectId})
const counts={};for(const l of listeners)counts[l.type]=(counts[l.type]||0)+1
console.log(expression,JSON.stringify(counts))
}
}
}finally{await b.close()}
