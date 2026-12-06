import { useEffect, useRef } from 'react'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, drawSelection, highlightActiveLine, keymap, lineNumbers } from '@codemirror/view'
import { javascript } from '@codemirror/lang-javascript'

export function Editor({ text, onChange, label, editable }: {
  text: string; onChange: (value: string) => void; label: string; editable: boolean
}) {
  const host = useRef<HTMLDivElement>(null)
  const instance = useRef<EditorView>(null)
  const change = useRef(onChange)
  const access = useRef(new Compartment())
  useEffect(() => { change.current = onChange }, [onChange])
  useEffect(() => {
    if (!host.current) return
    const editor = new EditorView({
      parent: host.current,
      extensions: [
        lineNumbers(), drawSelection(), highlightActiveLine(), javascript({ typescript: true, jsx: true }),
        EditorView.contentAttributes.of({ 'aria-label': label }),
        access.current.of([EditorState.readOnly.of(true), EditorView.editable.of(false)]),
        keymap.of([{ key: 'Escape', run(view) { view.contentDOM.blur(); return true } }]),
        EditorView.updateListener.of(update => {
          if (update.docChanged) change.current(update.state.doc.toString())
        }),
      ]
    })
    instance.current = editor
    return () => { editor.destroy(); instance.current = null }
  }, [label])
  useEffect(() => {
    const view = instance.current
    if (!view) return
    if (view.state.doc.toString() !== text) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
    view.dispatch({ effects: access.current.reconfigure([EditorState.readOnly.of(!editable), EditorView.editable.of(editable)]) })
  }, [text, editable, label])
  return <div ref={host} className="editor" />
}
