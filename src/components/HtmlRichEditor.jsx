import React, { useEffect, useRef, useState, useCallback } from 'react'
import {
  Bold,
  Italic,
  Underline,
  List,
  ListOrdered,
  Heading2,
  Heading3,
  Link as LinkIcon,
  Unlink,
  Quote,
  Minus,
  Eraser,
  Code,
  Eye,
} from 'lucide-react'

// Convert plain text into proper HTML paragraphs if needed
export function normalizeHtmlContent(val) {
  if (!val || typeof val !== 'string') return ''
  const trimmed = val.trim()
  if (!trimmed) return ''
  // If already contains HTML tags, return as is
  if (/<[a-z][\s\S]*>/i.test(trimmed)) {
    return trimmed
  }
  // Otherwise convert legacy double newlines to paragraphs and single newlines to <br>
  return trimmed
    .split(/\n\s*\n/)
    .map((block) => `<p>${block.replace(/\n/g, '<br />')}</p>`)
    .join('')
}

export default function HtmlRichEditor({
  id,
  label,
  value = '',
  onChange,
  disabled = false,
  minHeight = '180px',
  placeholder = 'Type your content here...',
  hint,
}) {
  const [viewMode, setViewMode] = useState('visual') // 'visual' | 'code'
  const [activeFormats, setActiveFormats] = useState({
    bold: false,
    italic: false,
    underline: false,
    ul: false,
    ol: false,
    h2: false,
    h3: false,
    blockquote: false,
  })

  const editorRef = useRef(null)
  const lastHtmlRef = useRef('')

  // Sync incoming value to contentEditable editor without losing cursor
  useEffect(() => {
    const normalized = normalizeHtmlContent(value)
    if (editorRef.current && normalized !== lastHtmlRef.current) {
      editorRef.current.innerHTML = normalized
      lastHtmlRef.current = normalized
    }
  }, [value])

  // Query which formatting styles are active at the current selection
  const updateActiveFormats = useCallback(() => {
    if (viewMode !== 'visual' || !editorRef.current) return
    try {
      const bold = document.queryCommandState('bold')
      const italic = document.queryCommandState('italic')
      const underline = document.queryCommandState('underline')
      const ul = document.queryCommandState('insertUnorderedList')
      const ol = document.queryCommandState('insertOrderedList')

      // Check current block tag
      const blockValue = (document.queryCommandValue('formatBlock') || '').toLowerCase()
      const h2 = blockValue === 'h2' || blockValue.includes('h2')
      const h3 = blockValue === 'h3' || blockValue.includes('h3')
      const blockquote = blockValue === 'blockquote' || blockValue.includes('blockquote')

      setActiveFormats({
        bold,
        italic,
        underline,
        ul,
        ol,
        h2,
        h3,
        blockquote,
      })
    } catch {
      // Ignore if document selection is unavailable
    }
  }, [viewMode])

  const handleInput = () => {
    if (!editorRef.current) return
    const html = editorRef.current.innerHTML
    lastHtmlRef.current = html
    onChange && onChange(html)
    updateActiveFormats()
  }

  const exec = (command, arg = null) => {
    if (disabled || viewMode !== 'visual' || !editorRef.current) return
    editorRef.current.focus()
    document.execCommand(command, false, arg)
    handleInput()
  }

  const handleFormatBlock = (tag) => {
    if (disabled || viewMode !== 'visual') return
    const current = (document.queryCommandValue('formatBlock') || '').toLowerCase()
    if (current.includes(tag.toLowerCase())) {
      // Toggle back to paragraph
      exec('formatBlock', '<p>')
    } else {
      exec('formatBlock', `<${tag}>`)
    }
  }

  const handleInsertLink = () => {
    if (disabled || viewMode !== 'visual') return
    const selection = window.getSelection()
    const selectedText = selection ? selection.toString() : ''
    const url = window.prompt('Enter link URL (e.g. https://... or mailto:...):', 'https://')
    if (!url) return
    if (!selectedText.trim()) {
      // Insert link with the URL as text if nothing was selected
      exec('insertHTML', `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`)
    } else {
      exec('createLink', url)
    }
  }

  const handleRemoveLink = () => {
    exec('unlink')
  }

  const handleClearFormat = () => {
    exec('removeFormat')
    exec('formatBlock', '<p>')
  }

  const handleSwitchMode = (mode) => {
    if (mode === viewMode) return
    setViewMode(mode)
    if (mode === 'visual') {
      // When switching back to visual, ensure innerHTML is up to date
      setTimeout(() => {
        if (editorRef.current) {
          const normalized = normalizeHtmlContent(value)
          editorRef.current.innerHTML = normalized
          lastHtmlRef.current = normalized
          editorRef.current.focus()
          updateActiveFormats()
        }
      }, 0)
    }
  }

  // Calculate rough word count
  const rawText = value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
  const wordCount = rawText ? rawText.split(' ').length : 0

  return (
    <div className="w-100">
      {label && (
        <div className="d-flex justify-content-between align-items-center mb-1">
          <label className="form-label small fw-semibold mb-0" htmlFor={id}>
            {label}
          </label>
          <span className="text-muted small" style={{ fontSize: '11px' }}>
            {wordCount} words &bull; HTML Supported
          </span>
        </div>
      )}

      <div
        className="border rounded bg-white overflow-hidden shadow-2xs"
        style={{ borderColor: '#d1d5db' }}
      >
        {/* Toolbar */}
        <div
          className="d-flex flex-wrap align-items-center justify-content-between p-1 px-2 border-bottom"
          style={{ backgroundColor: '#f8fafc', borderColor: '#e2e8f0', minHeight: '40px' }}
        >
          {/* Left toolbar: Formatting commands */}
          <div className="d-flex flex-wrap align-items-center gap-1">
            {/* Headings */}
            <button
              type="button"
              className={`btn btn-sm py-1 px-2 border-0 ${
                activeFormats.h2 ? 'btn-dark text-white' : 'btn-light text-secondary'
              }`}
              onMouseDown={(e) => {
                e.preventDefault()
                handleFormatBlock('h2')
              }}
              disabled={disabled || viewMode === 'code'}
              title="Heading 2 (Main section)"
            >
              <Heading2 className="w-4 h-4 inline" style={{ width: '15px', height: '15px' }} />
              <span className="ms-1 small fw-bold">H2</span>
            </button>

            <button
              type="button"
              className={`btn btn-sm py-1 px-2 border-0 ${
                activeFormats.h3 ? 'btn-dark text-white' : 'btn-light text-secondary'
              }`}
              onMouseDown={(e) => {
                e.preventDefault()
                handleFormatBlock('h3')
              }}
              disabled={disabled || viewMode === 'code'}
              title="Heading 3 (Sub section)"
            >
              <Heading3 className="w-4 h-4 inline" style={{ width: '15px', height: '15px' }} />
              <span className="ms-1 small fw-bold">H3</span>
            </button>

            <div
              className="vr mx-1 my-1"
              style={{ height: '18px', opacity: 0.25 }}
            />

            {/* Bold, Italic, Underline */}
            <button
              type="button"
              className={`btn btn-sm py-1 px-2 border-0 ${
                activeFormats.bold ? 'btn-dark text-white' : 'btn-light text-secondary'
              }`}
              onMouseDown={(e) => {
                e.preventDefault()
                exec('bold')
              }}
              disabled={disabled || viewMode === 'code'}
              title="Bold (Ctrl+B)"
            >
              <Bold style={{ width: '15px', height: '15px' }} />
            </button>

            <button
              type="button"
              className={`btn btn-sm py-1 px-2 border-0 ${
                activeFormats.italic ? 'btn-dark text-white' : 'btn-light text-secondary'
              }`}
              onMouseDown={(e) => {
                e.preventDefault()
                exec('italic')
              }}
              disabled={disabled || viewMode === 'code'}
              title="Italic (Ctrl+I)"
            >
              <Italic style={{ width: '15px', height: '15px' }} />
            </button>

            <button
              type="button"
              className={`btn btn-sm py-1 px-2 border-0 ${
                activeFormats.underline ? 'btn-dark text-white' : 'btn-light text-secondary'
              }`}
              onMouseDown={(e) => {
                e.preventDefault()
                exec('underline')
              }}
              disabled={disabled || viewMode === 'code'}
              title="Underline (Ctrl+U)"
            >
              <Underline style={{ width: '15px', height: '15px' }} />
            </button>

            <div
              className="vr mx-1 my-1"
              style={{ height: '18px', opacity: 0.25 }}
            />

            {/* Lists */}
            <button
              type="button"
              className={`btn btn-sm py-1 px-2 border-0 ${
                activeFormats.ul ? 'btn-dark text-white' : 'btn-light text-secondary'
              }`}
              onMouseDown={(e) => {
                e.preventDefault()
                exec('insertUnorderedList')
              }}
              disabled={disabled || viewMode === 'code'}
              title="Bullet List"
            >
              <List style={{ width: '15px', height: '15px' }} />
            </button>

            <button
              type="button"
              className={`btn btn-sm py-1 px-2 border-0 ${
                activeFormats.ol ? 'btn-dark text-white' : 'btn-light text-secondary'
              }`}
              onMouseDown={(e) => {
                e.preventDefault()
                exec('insertOrderedList')
              }}
              disabled={disabled || viewMode === 'code'}
              title="Numbered List"
            >
              <ListOrdered style={{ width: '15px', height: '15px' }} />
            </button>

            <div
              className="vr mx-1 my-1"
              style={{ height: '18px', opacity: 0.25 }}
            />

            {/* Quote & Divider */}
            <button
              type="button"
              className={`btn btn-sm py-1 px-2 border-0 ${
                activeFormats.blockquote ? 'btn-dark text-white' : 'btn-light text-secondary'
              }`}
              onMouseDown={(e) => {
                e.preventDefault()
                handleFormatBlock('blockquote')
              }}
              disabled={disabled || viewMode === 'code'}
              title="Quote block"
            >
              <Quote style={{ width: '15px', height: '15px' }} />
            </button>

            <button
              type="button"
              className="btn btn-sm py-1 px-2 border-0 btn-light text-secondary"
              onMouseDown={(e) => {
                e.preventDefault()
                exec('insertHorizontalRule')
              }}
              disabled={disabled || viewMode === 'code'}
              title="Horizontal Divider"
            >
              <Minus style={{ width: '15px', height: '15px' }} />
            </button>

            {/* Links */}
            <button
              type="button"
              className="btn btn-sm py-1 px-2 border-0 btn-light text-secondary"
              onMouseDown={(e) => {
                e.preventDefault()
                handleInsertLink()
              }}
              disabled={disabled || viewMode === 'code'}
              title="Insert Link"
            >
              <LinkIcon style={{ width: '15px', height: '15px' }} />
            </button>

            <button
              type="button"
              className="btn btn-sm py-1 px-2 border-0 btn-light text-secondary"
              onMouseDown={(e) => {
                e.preventDefault()
                handleRemoveLink()
              }}
              disabled={disabled || viewMode === 'code'}
              title="Remove Link"
            >
              <Unlink style={{ width: '15px', height: '15px' }} />
            </button>

            {/* Clear Format */}
            <button
              type="button"
              className="btn btn-sm py-1 px-2 border-0 btn-light text-secondary"
              onMouseDown={(e) => {
                e.preventDefault()
                handleClearFormat()
              }}
              disabled={disabled || viewMode === 'code'}
              title="Clear formatting"
            >
              <Eraser style={{ width: '15px', height: '15px' }} />
            </button>
          </div>

          {/* Right toolbar: Visual vs HTML toggle */}
          <div className="d-flex align-items-center gap-1 mt-1 mt-sm-0">
            <div className="btn-group btn-group-sm" role="group">
              <button
                type="button"
                className={`btn py-1 px-2 border-0 ${
                  viewMode === 'visual'
                    ? 'btn-dark text-white fw-semibold'
                    : 'btn-outline-secondary'
                }`}
                onClick={() => handleSwitchMode('visual')}
                title="Visual Editor (Format while typing)"
              >
                <Eye className="inline me-1" style={{ width: '13px', height: '13px' }} />
                Visual
              </button>
              <button
                type="button"
                className={`btn py-1 px-2 border-0 ${
                  viewMode === 'code'
                    ? 'btn-dark text-white fw-semibold'
                    : 'btn-outline-secondary'
                }`}
                onClick={() => handleSwitchMode('code')}
                title="Edit HTML Source directly"
              >
                <Code className="inline me-1" style={{ width: '13px', height: '13px' }} />
                HTML
              </button>
            </div>
          </div>
        </div>

        {/* Editor Area */}
        {viewMode === 'visual' ? (
          <div
            id={id}
            ref={editorRef}
            contentEditable={!disabled}
            suppressContentEditableWarning
            onInput={handleInput}
            onKeyUp={updateActiveFormats}
            onMouseUp={updateActiveFormats}
            onFocus={updateActiveFormats}
            data-placeholder={placeholder}
            className="p-3 outline-none html-rich-editable"
            style={{
              minHeight,
              cursor: disabled ? 'not-allowed' : 'text',
              backgroundColor: disabled ? '#f9fafb' : '#ffffff',
              fontSize: '14.5px',
              lineHeight: '1.65',
              color: '#1e293b',
              overflowY: 'auto',
            }}
          />
        ) : (
          <textarea
            id={id ? `${id}-code` : undefined}
            className="form-control border-0 rounded-0 p-3 font-monospace"
            rows="8"
            style={{
              minHeight,
              fontSize: '13px',
              backgroundColor: '#0f172a',
              color: '#e2e8f0',
              lineHeight: '1.5',
            }}
            value={value || ''}
            onChange={(e) => {
              const nextVal = e.target.value
              lastHtmlRef.current = nextVal
              onChange && onChange(nextVal)
            }}
            disabled={disabled}
            placeholder="Type or paste HTML code here..."
          />
        )}

        {/* Footer info bar */}
        <div
          className="d-flex justify-content-between align-items-center px-3 py-1 bg-light border-top text-muted small"
          style={{ fontSize: '11px', borderColor: '#e2e8f0' }}
        >
          <span>
            {viewMode === 'visual'
              ? '✨ Visual mode: format text live while typing'
              : '⚡ HTML mode: editing raw source tags directly'}
          </span>
          <span>{hint || 'Changes are saved as clean HTML'}</span>
        </div>
      </div>
    </div>
  )
}
