import React, { useEffect, useState } from 'react'
import { ArrowLeft, ShieldCheck } from 'lucide-react'
import {
  DEFAULT_LEGAL_PAGES,
  fetchLegalPagesFromSupabase,
  getCachedLegalPages,
  LEGAL_PAGES_UPDATED_EVENT,
} from '../lib/siteContent'
import { normalizeHtmlContent } from './HtmlRichEditor'

function sanitizeLegalHtml(html) {
  if (!html || typeof html !== 'string') return ''
  let clean = html.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
  clean = clean.replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
  clean = clean.replace(/\son\w+\s*=\s*(['"]).*?\1/gi, '')
  clean = clean.replace(/\son\w+\s*=\s*[^>\s]+/gi, '')
  clean = clean.replace(/href\s*=\s*(['"])\s*javascript:[^'"]*\1/gi, 'href="#"')
  return clean
}

export default function LegalPageScreen({ slug = 'privacy', onSelectSlug, onBack }) {
  const [pages, setPages] = useState(() => getCachedLegalPages() || DEFAULT_LEGAL_PAGES)

  useEffect(() => {
    let active = true
    fetchLegalPagesFromSupabase()
      .then((rows) => {
        if (active && Array.isArray(rows) && rows.length > 0) setPages(rows)
      })
      .catch(() => {})

    const onUpdated = (e) => {
      if (Array.isArray(e.detail) && e.detail.length > 0) setPages(e.detail)
    }
    window.addEventListener(LEGAL_PAGES_UPDATED_EVENT, onUpdated)
    return () => {
      active = false
      window.removeEventListener(LEGAL_PAGES_UPDATED_EVENT, onUpdated)
    }
  }, [])

  const activePages = pages.filter((p) => p.isActive !== false)
  const currentPage =
    activePages.find((p) => p.slug === slug) ||
    pages.find((p) => p.slug === slug) ||
    activePages[0] ||
    DEFAULT_LEGAL_PAGES[0]

  const rawBody = String(currentPage?.content || '')
  const hasContent = Boolean(rawBody.trim())
  const htmlContent = sanitizeLegalHtml(normalizeHtmlContent(rawBody))

  return (
    <div className="max-w-[960px] mx-auto px-4 sm:px-6 py-8 sm:py-12">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 hover:text-slate-950 mb-6 transition"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to Home
      </button>

      {activePages.length > 1 && (
        <div className="flex flex-wrap gap-2 mb-6">
          {activePages.map((page) => {
            const isCurrent = page.slug === currentPage.slug
            return (
              <button
                key={page.slug}
                type="button"
                onClick={() => onSelectSlug && onSelectSlug(page.slug)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition border ${
                  isCurrent
                    ? 'bg-slate-950 text-white border-slate-950'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                }`}
              >
                {page.title}
              </button>
            )
          })}
        </div>
      )}

      <article className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-6 sm:p-10">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
          <ShieldCheck className="w-4 h-4 text-slate-700" />
          <span>Harsha cars Policy</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-950 tracking-tight">
          {currentPage.title}
        </h1>
        {currentPage.updatedAt && (
          <p className="text-xs text-slate-500 mt-1.5">
            Last updated: {new Date(currentPage.updatedAt).toLocaleDateString('en-IN', {
              year: 'numeric',
              month: 'short',
              day: 'numeric',
            })}
          </p>
        )}

        <div className="mt-6 pt-6 border-t border-slate-100">
          {!hasContent ? (
            <p className="text-slate-500">No content has been added for this policy yet.</p>
          ) : (
            <div
              className="legal-html-content text-sm sm:text-[15px] text-slate-700 leading-relaxed"
              dangerouslySetInnerHTML={{ __html: htmlContent }}
            />
          )}
        </div>
      </article>
    </div>
  )
}
