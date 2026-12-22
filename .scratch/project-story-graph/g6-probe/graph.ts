import {Graph} from '@antv/g6'
const w=window as any
export function setup(){
const node=document.querySelector<HTMLElement>('#view')!, list=document.querySelector('#list')!,out=document.querySelector('output')!
let g:Graph|undefined
function clear(){if(g){g.destroy();g=undefined}list.replaceChildren()}
const paint=()=>new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())))
w.run=async(n:number,m:number,en=false,dark=false)=>{
 clear()
 const start=performance.now(),ink=dark?'#eff6ff':'#152641'
 document.body.style.background=dark?'#172131':'#f6f9fd';document.body.style.color=ink
 const names=en?['Lin Du','Jiang Tao','Lin Du','Research laboratory of industrial automation']:['林渡','江涛','林渡','自动化设备研究中心实验室']
 const labels=en?['Older brother','Business partners','Mentor']:['哥哥','合伙人','导师']
 const nodes=Array.from({length:n},(_,i)=>({id:'p'+i,data:{name:names[i]??(en?'Role ':'身份')+i}}))
 const edges=Array.from({length:m},(_,i)=>{
 const j=i-2,a=n===12?(i<13?0:i-12):j%n,b=n===12?(i<13?i-1:i-11):(a+1+Math.floor(j/n))%n
 return {id:'r'+i,source:'p'+(i<3?(i===2?0:1):a),target:'p'+(i<3?(i===2?1:0):b),data:{label:labels[i]??(en?'Link ':'关系')+i}}
 })
 const pick=(id:string)=>{out.value=id+' '+(edges.find(e=>e.id===id)?.data.label??nodes.find(e=>e.id===id)?.data.name);w.clicks++}
 w.clicks=0
 const graph=g=new Graph({container:node,animation:false,padding:32,data:{nodes,edges},autoFit:'view',
 layout:n===12?{type:'concentric',sortBy:(d:any)=>d.id==='p0'?10:1,nodeSize:85,nodeSpacing:6,preventOverlap:true}:{type:'d3-force',iterations:120},
 node:{style:{size:n>30?14:32,fill:d=>['#3577c6','#b76a32','#6f5dc8','#398786','#b44261','#597a41'][Number(d.id.slice(1))%6],labelText:d=>String(d.data?.name),labelFill:ink,labelFontSize:14,labelMaxWidth:110,labelWordWrap:true}},
 edge:{style:{stroke:dark?'#99adca':'#607c9a',lineWidth:1.5,lineAppendWidth:3,endArrow:d=>d.id!=='r1',labelText:d=>n>12||Number(d.id!.slice(1))<3?String(d.data?.label):'',labelFill:ink,labelBackground:true,labelBackgroundFill:dark?'#172131':'#ffffff'}},
 transforms:[{type:'process-parallel-edges',mode:'bundle',distance:32}],
 behaviors:['drag-canvas','zoom-canvas','auto-adapt-label']})
 graph.on('node:click',(e:any)=>pick(e.target.id));graph.on('edge:click',(e:any)=>pick(e.target.id))
 for(const edge of edges){const b=document.createElement('button');b.textContent=edge.data.label;b.onclick=()=>pick(edge.id);list.append(b)}
 await graph.render()
 if(n===12 && graph.getZoom()<0.94){await graph.zoomTo(0.94,false);await graph.focusElement('p0',false)}
 await paint()
 const first=performance.now()-start
 w.pos=(id:string)=>graph.getViewportByCanvas(graph.getElementPosition(id))
 w.filter=async()=>{await graph.hideElement('r1',false);const hidden=graph.getElementVisibility('r1');await graph.showElement('r1',false);return [hidden,graph.getElementVisibility('r1')]}
 w.fit=()=>graph.fitView({},false);w.expand=async(redraw:boolean)=>{
 await graph.zoomTo(graph.getZoom()*1.08,false);await graph.translateBy([12,5],false)
 const p=w.pos('p0'),[x,y]=graph.getElementPosition('p1'),z=graph.getZoom()
 graph.addData({nodes:[{id:'p'+n,data:{name:'New'},style:{x:x+80,y:y+72}}],edges:[{id:'extra',source:'p1',target:'p'+n,data:{label:'New'}}]})
 const t=performance.now()
 if(redraw)await graph.render();else await graph.draw()
 await paint()
 const q=w.pos('p0')
 return [Math.hypot(p[0]-q[0],p[1]-q[1]),graph.getZoom()-z,performance.now()-t,graph.getNodeData().length,graph.getEdgeData().length]}
 return [first,graph.getNodeData().every(d=>w.pos(d.id).every(Number.isFinite)),graph.getZoom()]
}
return ()=>{clear();delete w.run;delete w.pos;delete w.expand;delete w.fit;delete w.filter}
}
