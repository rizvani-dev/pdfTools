import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, BrainCircuit, Check, ChevronDown, Copy, Download, FileText, LoaderCircle, LockKeyhole, MessageCircle, Sparkles } from 'lucide-react'
import { api, processPdfOnServer } from './lib/api.js'
import { MAX_FILE_BYTES } from './lib/limits.js'

const actions = [
  { id: 'summary', title: 'Summary', description: 'Key points at a glance', Icon: FileText },
  { id: 'simplify', title: 'Explain simply', description: 'Clear language, less jargon', Icon: Sparkles },
  { id: 'quiz', title: 'Make a quiz', description: 'Practice questions and answers', Icon: Check },
  { id: 'ask', title: 'Ask a question', description: 'Find an answer in your PDF', Icon: MessageCircle },
]

export default function AiPdfPage({ session }) {
  const [file, setFile] = useState(null)
  const [documentText, setDocumentText] = useState('')
  const [task, setTask] = useState('summary')
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [availability, setAvailability] = useState('checking')
  const [copied, setCopied] = useState(false)
  const [downloading, setDownloading] = useState(false)

  useEffect(() => {
    document.title = 'AI PDF Assistant: Summarize and Ask Questions | Toolify'
    checkAvailability()
  }, [])

  async function checkAvailability() {
    setAvailability('checking')
    try { setAvailability((await api.ai.status()).available ? 'ready' : 'not-configured') }
    catch { setAvailability('api-offline') }
  }

  function chooseFile(next) {
    setError('')
    setAnswer('')
    setDocumentText('')
    setFile(null)
    if (!next) return
    if (next.type !== 'application/pdf' && !next.name.toLowerCase().endsWith('.pdf')) {
      setError('Choose a PDF document.')
      return
    }
    if (next.size > MAX_FILE_BYTES) {
      setError('This PDF is larger than the 50 MB limit.')
      return
    }
    setFile(next)
  }

  async function runAssist(nextTask = task) {
    if (!file) return setError('Choose a PDF to get started.')
    if (nextTask === 'ask' && !question.trim()) return setError('Write a question about your PDF first.')
    setBusy(true)
    setError('')
    setProgress(8)
    try {
      let text = documentText
      if (!text) {
        setProgress(15)
        const extracted = await processPdfOnServer('pdf-to-text', [file], {}, percent => {
          setProgress(percent < 100 ? Math.max(12, Math.round(percent * 0.4)) : 52)
        })
        text = (await extracted.blob.text()).trim()
        if (!text) throw new Error('No selectable text was found. Scanned PDFs need OCR, which is not available yet.')
        setDocumentText(text)
      }
      setTask(nextTask)
      setProgress(64)
      const result = await api.ai.assist({ text: text.slice(0, 40000), task: nextTask, question: nextTask === 'ask' ? question.trim() : '' })
      setAnswer(result.answer)
      setProgress(100)
    } catch (requestError) {
      setError(requestError.response?.data?.error || requestError.message || 'The assistant could not process this PDF.')
    } finally {
      setBusy(false)
      window.setTimeout(() => setProgress(0), 900)
    }
  }

  function clearDocument() {
    setFile(null)
    setDocumentText('')
    setAnswer('')
    setQuestion('')
    setError('')
    setProgress(0)
  }

  async function copyAnswer() {
    try {
      await navigator.clipboard.writeText(answer)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setError('Could not access the clipboard. Select the answer text and copy it manually.')
    }
  }

  async function downloadAnswer() {
    setDownloading(true)
    setError('')
    try { await api.ai.exportPdf(currentAction?.title || 'AI PDF answer', answer) }
    catch (downloadError) { setError(downloadError.message || 'Could not create the PDF download.') }
    finally { setDownloading(false) }
  }

  const currentAction = actions.find(action => action.id === task)
  if (!session?.user) return <div className="page-wrap ai-page"><div className="breadcrumb"><Link to="/">Home</Link><span>/</span>AI PDF assistant</div><div className="ai-signin-card"><span className="ai-side-icon"><LockKeyhole size={20}/></span><div className="section-kicker">MEMBERS ONLY</div><h1>Sign in to use the AI PDF assistant.</h1><p>Create a free Toolify account or sign in to summarize PDFs, build quizzes, and ask document questions.</p><div><Link className="button button-primary" to="/login" state={{ from: '/ai-pdf' }}>Sign in <ArrowRight size={16}/></Link><Link className="button button-outline" to="/register" state={{ from: '/ai-pdf' }}>Create account</Link></div></div></div>
  return <div className="page-wrap ai-page">
    <div className="breadcrumb"><Link to="/">Home</Link><span>/</span>AI PDF assistant</div>
    <header className="page-heading ai-heading"><span className="tool-icon violet"><BrainCircuit size={23}/></span><div className="section-kicker">YOUR PDF STUDY BUDDY</div><h1>Make sense of <span>any PDF.</span></h1><p>Summarize documents, simplify complex writing, create a study quiz, or ask questions about the text.</p></header>
    <div className="ai-workspace">
      <section className="ai-input-card">
        <div className="ai-card-title"><span className="ai-step">1</span><div><b>Choose a document</b><small>Your PDF is extracted temporarily for this request.</small></div></div>
        <label className={`ai-dropzone${file ? ' has-file' : ''}`}><input type="file" accept="application/pdf,.pdf" onChange={event => { chooseFile(event.target.files?.[0]); event.target.value = '' }}/><span className="ai-file-icon"><FileText size={25}/></span><b>{file ? file.name : 'Drop your PDF here'}</b><small>{file ? `${(file.size / 1024 / 1024).toFixed(1)} MB · choose another PDF` : <>or <em>browse files</em> on your device</>}</small><span className="ai-size-note">PDF · up to 50 MB</span></label>
        <div className="ai-card-title ai-step-two"><span className="ai-step">2</span><div><b>What would you like to do?</b><small>Get another answer from this PDF whenever you need one.</small></div></div>
        <div className="ai-actions">{actions.map(({ id, title, description, Icon }) => <button key={id} className={`ai-action${task === id ? ' active' : ''}`} type="button" onClick={() => { setTask(id); setError('') }}><Icon size={17}/><span><b>{title}</b><small>{description}</small></span></button>)}</div>
        {task === 'ask' && <label className="field-label ai-question-label">Your question<input className="text-input" maxLength={800} value={question} onChange={event => setQuestion(event.target.value)} placeholder="What are the main findings?"/></label>}
        {error && <div className="alert alert-error" role="alert">{error}</div>}
        {availability !== 'ready' && <div className={`ai-availability-panel ${availability === 'api-offline' || availability === 'not-configured' ? 'unavailable' : ''}`} role="status">{availability === 'checking' ? <>Checking AI availability… <LoaderCircle className="spin" size={13}/></> : availability === 'not-configured' ? <>The AI provider key is missing from the backend configuration.</> : availability === 'api-offline' ? <>Could not reach the Toolify API. For local use, start the backend on port 3000. For production, set <code>VITE_API_URL</code> to your backend address ending in <code>/api</code> and allow the site origin in backend <code>CLIENT_ORIGIN</code>.</> : null}</div>}
        <div className="ai-submit-row"><button className="button button-primary" type="button" onClick={() => runAssist(task)} disabled={!file || busy || availability !== 'ready'}>{busy ? <><LoaderCircle className="spin"/> Working on it…</> : <><Sparkles size={17}/>{task === 'ask' ? 'Ask about this PDF' : task === 'quiz' ? 'Create my quiz' : task === 'simplify' ? 'Explain this PDF' : 'Summarize this PDF'}</>}</button>{file && <button className="ai-clear" type="button" onClick={clearDocument} disabled={busy}>Clear PDF</button>}{availability === 'api-offline' && <button className="ai-clear" type="button" onClick={checkAvailability} disabled={busy}>Retry connection</button>}</div>
        {busy && <div className="ai-progress" role="status"><div className="process-progress-meta"><span>{progress < 55 ? 'Reading PDF text' : 'Preparing your answer'}</span><b>{progress}%</b></div><div className="process-progress-track" role="progressbar" aria-label="AI document processing" aria-valuemin="0" aria-valuemax="100" aria-valuenow={progress}><span style={{ width: `${progress}%` }}/></div></div>}
      </section>
      <aside className="ai-side-card"><div className="ai-side-icon"><LockKeyhole size={19}/></div><h2>Built for quick understanding</h2><ul><li><Check size={15}/> Sign-in protected</li><li><Check size={15}/> PDF is not saved by Toolify</li><li><Check size={15}/> Answers based on your document</li><li><Check size={15}/> Reuse the same PDF for follow-ups</li></ul><div className="ai-privacy-note"><b>Privacy note</b><p>When you request an answer, extracted text is sent to OpenRouter and an available model provider. Avoid uploading sensitive or confidential documents. Toolify does not store your PDF or extracted text.</p></div><Link className="text-link" to="/all-tools">Explore PDF tools <ArrowRight size={15}/></Link></aside>
      {answer && <section className="ai-answer" aria-live="polite"><div className="ai-answer-heading"><span><Sparkles size={18}/><b>{currentAction?.title || 'Answer from your PDF'}</b></span><div className="ai-answer-actions"><button type="button" onClick={copyAnswer} title={copied ? 'Copied answer' : 'Copy all answer text'} aria-label={copied ? 'Answer copied' : 'Copy all answer text'}><Copy size={17}/><span>{copied ? 'Copied' : 'Copy'}</span></button><button type="button" onClick={downloadAnswer} disabled={downloading} title="Download answer as a branded PDF" aria-label="Download answer as a branded PDF">{downloading ? <LoaderCircle className="spin" size={17}/> : <Download size={17}/>}<span>{downloading ? 'Preparing' : 'Download PDF'}</span></button><button type="button" className="ai-dismiss" onClick={() => setAnswer('')} title="Dismiss answer" aria-label="Dismiss answer">×</button></div></div><div className="ai-answer-body">{answer}</div>{task !== 'ask' && <button className="ai-followup" type="button" onClick={() => setTask('ask')}>Ask a follow-up question <ArrowRight size={14}/></button>}</section>}
    </div>
    <section className="ai-faq"><h2>AI PDF assistant FAQ</h2><details><summary>Does it work with scanned PDFs?<ChevronDown size={16}/></summary><p>This version reads selectable PDF text. Scanned pages need OCR, which is not available yet.</p></details><details><summary>Is this AI assistant free?<ChevronDown size={16}/></summary><p>Toolify uses OpenRouter’s free model router when configured. Free provider capacity and request limits can change, so availability is not guaranteed.</p></details></section>
  </div>
}
