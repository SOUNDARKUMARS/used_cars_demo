import { useEffect, useState } from 'react'
import { ArrowLeft, ShieldCheck, FileText, Award } from 'lucide-react'
import {
  DEFAULT_HERO_CONTENT,
  fetchHeroContentFromSupabase,
  getCachedHeroContent,
  HERO_CONTENT_STORAGE_KEY,
} from '../lib/supabase'
import { BRAND_NAME } from '../config/brand'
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

const DOC_META = {
  privacy: {
    title: 'Privacy Policy',
    subtitle: `How ${BRAND_NAME} collects, uses, and protects your information.`,
    field: 'privacyPolicy',
    Icon: ShieldCheck,
  },
  terms: {
    title: 'Terms of Service',
    subtitle: `Terms governing your use of ${BRAND_NAME} and vehicle inquiries.`,
    field: 'termsOfService',
    Icon: FileText,
  },
  certification: {
    title: 'Certification Standards',
    subtitle: `Our multi-point inspection and verification benchmarks at ${BRAND_NAME}.`,
    field: 'certificationStandards',
    Icon: Award,
  },
}

export default function LegalDocumentScreen({ docType = 'privacy', onBack, onNavigate }) {
  const [content, setContent] = useState(() => getCachedHeroContent() || DEFAULT_HERO_CONTENT)

  useEffect(() => {
    const handleUpdate = (e) => {
      if (e.type === 'nova_hero_content_updated' && e.detail) {
        setContent(e.detail)
      } else if (e.key === HERO_CONTENT_STORAGE_KEY) {
        const cached = getCachedHeroContent()
        if (cached) setContent(cached)
      }
    }
    window.addEventListener('nova_hero_content_updated', handleUpdate)
    window.addEventListener('storage', handleUpdate)
    fetchHeroContentFromSupabase()
      .then((fresh) => {
        if (fresh) setContent(fresh)
      })
      .catch(() => {})

    return () => {
      window.removeEventListener('nova_hero_content_updated', handleUpdate)
      window.removeEventListener('storage', handleUpdate)
    }
  }, [])

  const meta = DOC_META[docType] || DOC_META.privacy
  const { Icon } = meta
  const rawBody = content?.[meta.field] || DEFAULT_HERO_CONTENT[meta.field] || ''
  const hasContent = Boolean(rawBody && rawBody.trim())
  const htmlContent = sanitizeLegalHtml(normalizeHtmlContent(rawBody))

  return (
    <section className="max-w-[900px] mx-auto px-4 sm:px-6 py-8 sm:py-12">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 hover:text-slate-950 mb-6 transition"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to Home
      </button>

      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-6 sm:p-10">
        <div className="flex items-start gap-4 pb-6 border-b border-slate-100">
          <div className="w-11 h-11 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
            <Icon className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-950">{meta.title}</h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">{meta.subtitle}</p>
          </div>
        </div>

        <div className="py-6">
          {hasContent ? (
            <div
              className="legal-html-content text-sm sm:text-[15px] leading-relaxed text-slate-700"
              dangerouslySetInnerHTML={{ __html: htmlContent }}
            />
          ) : (
            <p className="text-slate-400">No content configured yet.</p>
          )}
        </div>

        {onNavigate && (
          <div className="pt-6 border-t border-slate-100 flex flex-wrap gap-3 text-xs font-semibold">
            {Object.entries(DOC_META).map(([key, item]) => (
              <button
                key={key}
                type="button"
                onClick={() => onNavigate(key)}
                className={`px-3.5 py-2 rounded-lg border transition ${
                  key === docType
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {item.title}
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
