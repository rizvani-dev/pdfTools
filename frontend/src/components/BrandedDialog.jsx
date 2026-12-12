import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { FileText, X } from 'lucide-react'
import './BrandedDialog.css'

const DialogContext = createContext(null)
export function useBrandedDialog() { return useContext(DialogContext) }

export function BrandedDialogProvider({ children }) {
  const [dialog, setDialog] = useState(null)
  const resolve = useRef(null)
  function open(options) { return new Promise(done => { resolve.current=done; setDialog(options) }) }
  function finish(value) { resolve.current?.(value); resolve.current=null; setDialog(null) }
  useEffect(()=>{if(!dialog)return;const onKeyDown=event=>{if(event.key==='Escape')finish(null)};window.addEventListener('keydown',onKeyDown);return()=>window.removeEventListener('keydown',onKeyDown)},[dialog])
  const prompt = (title, initialValue='', description='') => open({ type:'prompt', title, value:initialValue, description })
  const confirm = (title, description='Are you sure you want to continue?') => open({ type:'confirm', title, description })
  return <DialogContext.Provider value={{ prompt, confirm }}>
    {children}
    {dialog&&<div className="toolify-dialog-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)finish(null)}}><form className="toolify-dialog" role="dialog" aria-modal="true" aria-labelledby="toolify-dialog-title" onSubmit={event=>{event.preventDefault();finish(dialog.type==='prompt'?event.currentTarget.elements.namedItem('dialogValue').value:true)}}>
      <button type="button" className="icon-button toolify-dialog-close" aria-label="Close" onClick={()=>finish(null)}><X size={17}/></button>
      <span className="toolify-dialog-brand"><span className="brand-mark"><FileText size={20}/></span><b>toolify<span>.</span></b></span>
      <h2 id="toolify-dialog-title">{dialog.title}</h2>{dialog.description&&<p>{dialog.description}</p>}
      {dialog.type==='prompt'&&<textarea autoFocus name="dialogValue" className="text-input toolify-dialog-input" defaultValue={dialog.value} rows="4" maxLength="500"/>}
      <div className="toolify-dialog-actions"><button type="button" className="button button-outline" onClick={()=>finish(null)}>Cancel</button><button type="submit" className="button button-primary">{dialog.type==='prompt'?'Continue':'Confirm'}</button></div>
    </form></div>}
  </DialogContext.Provider>
}
