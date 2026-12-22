import React,{useEffect} from 'react'
import {createRoot} from 'react-dom/client'
const w=window as any
function View(){
 useEffect(()=>{let end=false,cleanup=()=>{}
 import('./graph').then(m=>{if(!end)cleanup=m.setup()})
 return ()=>{end=true;cleanup()}},[])
 return <><div id="view"/><div id="list"/><output/></>
}
const root=createRoot(document.querySelector('#root')!)
w.mount=()=>root.render(<React.StrictMode><View/></React.StrictMode>)
w.unmount=()=>root.render(null)
