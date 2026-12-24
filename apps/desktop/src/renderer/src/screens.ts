import {
  Blocks,
  Bot,
  BookOpen,
  Brain,
  Compass,
  FileQuestion,
  Globe,
  LineChart,
  Mic,
  Newspaper,
  PenLine,
  Settings,
  type LucideIcon
} from 'lucide-react'
import type { ScreenId } from '@jarvis/shared'

export type ScreenMeta = {
  label: string
  icon: LucideIcon
  description: string
  emptyTitle: string
  emptyBody: string
  primaryAction: string
}

/** Copy and icon for every screen. Keys must cover every id in @jarvis/shared SCREENS. */
export const SCREEN_META: Record<ScreenId, ScreenMeta> = {
  today: {
    label: 'Today',
    icon: Compass,
    description: 'Your next block, due cards and honest progress.',
    emptyTitle: 'No reading or revision queued',
    emptyBody: 'Open a PDF to start another focus block, or import a book into your library.',
    primaryAction: 'Start a study block'
  },
  study: {
    label: 'Study',
    icon: BookOpen,
    description: 'Library, reader, bookmarks and the focus timer.',
    emptyTitle: 'Your library is empty',
    emptyBody: 'Add a PDF, set a start bookmark, read, and finish with the recall gate.',
    primaryAction: 'Add a PDF'
  },
  syllabus: {
    label: 'Syllabus',
    icon: Brain,
    description: 'Coverage by micro-theme. Progress rises only when recall passes.',
    emptyTitle: 'No syllabus loaded',
    emptyBody: 'Load the syllabus tree to track coverage down to micro-themes.',
    primaryAction: 'Load syllabus'
  },
  pyq: {
    label: 'PYQ Lab',
    icon: FileQuestion,
    description: 'Previous-year questions, traps and mistake autopsy.',
    emptyTitle: 'No questions imported',
    emptyBody: 'Import the verified PYQ dataset to start drills and trend analysis.',
    primaryAction: 'Import PYQs'
  },
  mains: {
    label: 'Mains',
    icon: PenLine,
    description: 'Answer writing, rubric evaluation and handwriting practice.',
    emptyTitle: 'No answers evaluated',
    emptyBody: 'Write or upload an answer to get rubric-based feedback.',
    primaryAction: 'Write an answer'
  },
  ca: {
    label: 'Current Affairs',
    icon: Newspaper,
    description: 'Offline headline digest from publisher feed snapshots.',
    emptyTitle: 'No digest yet',
    emptyBody: 'Import a local publisher feed snapshot to build your digest.',
    primaryAction: 'Import local snapshot'
  },
  interview: {
    label: 'Interview',
    icon: Mic,
    description: 'Private text-only interview rehearsal.',
    emptyTitle: 'No text practice started',
    emptyBody: 'Choose optional DAF topics or start with general prompts. No recording.',
    primaryAction: 'Start text practice'
  },
  browser: {
    label: 'Focus Browser',
    icon: Globe,
    description: 'Ad-free, Shorts-free lectures from your allowlist.',
    emptyTitle: 'No lectures allowed yet',
    emptyBody: 'Add the channels you trust. Everything else stays blocked.',
    primaryAction: 'Add a channel'
  },
  insights: {
    label: 'Insights',
    icon: LineChart,
    description: 'Verified retained minutes, calibration and forecasts.',
    emptyTitle: 'Not enough data',
    emptyBody: 'Complete a few sessions with recall gates to see your real numbers.',
    primaryAction: 'Start a study block'
  },
  mods: {
    label: 'Mods',
    icon: Blocks,
    description: 'Small add-ons for panels, bands, commands and themes, each in its own sandbox.',
    emptyTitle: 'No mods yet',
    emptyBody: 'Install an example, or drop in a mod folder that you or your bot wrote.',
    primaryAction: 'Install an example'
  },
  agent: {
    label: 'Agent',
    icon: Bot,
    description: 'Ask for anything in the app. Risky steps always wait for your tap.',
    emptyTitle: 'No messages yet',
    emptyBody: 'Try “plan 4 hours”, “open pyq” or “start timer”. These work without AI.',
    primaryAction: 'Send'
  },
  settings: {
    label: 'Settings',
    icon: Settings,
    description: 'AI providers, folders and privacy.',
    emptyTitle: 'Nothing configured',
    emptyBody: 'Choose your library and vault folders and connect a free AI provider.',
    primaryAction: 'Open setup'
  }
}
