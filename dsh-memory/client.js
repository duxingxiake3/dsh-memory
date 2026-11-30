window.__ModuleLoader__.load({
  id: 'dsh-memory',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useState } = React

    const ROUTE = 'memory/api'
    const NS = 'memory'

    const EN = {
      panel: 'Memory',
      title: 'Memory',
      subtitle: '{sessions} sessions · {workspaces} workspaces · profile confidence {confidence}%',
      refresh: 'Refresh',
      refine: 'Refine profile',
      briefTitle: 'AI summary',
      briefBadge: 'AI',
      briefMeta: 'From {sessions} sessions · updated {time}',
      briefRegenerate: 'Regenerate',
      briefQueued: 'Regenerating the AI summary…',
      generating: 'Generating…',
      activityStrip: '{yesterday} yesterday · {week} in the last 7 days',
      focus: 'Recently working on',
      nextAction: 'Next step',
      blocker: 'Current blocker',
      longBlocker: 'Long-term blocker',
      noNext: 'No pending next step recorded.',
      noBlocker: 'No recurring blocker detected yet.',
      focusIn: 'in {workspace}',
      profile: 'User profile',
      confidence: 'Confidence {value}%',
      updated: 'Updated {time}',
      noProfile: 'No profile learned yet. Keep chatting and memory will grow.',
      style: 'Communication style',
      technical: 'Technical level',
      preferences: 'Preferences',
      painPoints: 'Known difficulties',
      goals: 'Goals',
      habits: 'Work habits',
      moreProfile: 'More profile details',
      stats: 'Statistics',
      workspaces: 'Workspaces',
      sessionsLabel: 'Sessions',
      summarized: 'Summarized',
      pending: 'Pending',
      modelCalls: 'Model calls',
      dataDir: 'Data directory',
      modelRoute: 'Summary model',
      routeUnavailable: 'Unavailable — heuristic mode',
      yesterday: 'Yesterday',
      last7days: 'Last 7 days',
      nextSteps: 'Next steps',
      progress: 'Progress',
      topics: 'Topics',
      recentSessions: 'Recent sessions',
      workspaceNotes: 'Workspace notes',
      globalNotes: 'Notes',
      notesLabel: 'Notes',
      globalRecent: 'Recent activity',
      noWorkspace: 'No workspace memory yet.',
      noYesterday: 'No recorded activity yesterday.',
      noWeek: 'No recorded activity in the last 7 days.',
      noNotes: 'No notes yet.',
      addNote: 'Add note',
      notePlaceholder: 'A preference, difficulty, goal, or fact later sessions should know',
      noteKind: 'Kind',
      noteScope: 'Scope',
      chooseWorkspace: 'Workspace',
      save: 'Save',
      saving: 'Saving…',
      deleteNote: 'Delete note',
      kindPreference: 'Preference',
      kindPainPoint: 'Difficulty',
      kindGoal: 'Goal',
      kindProgress: 'Progress',
      kindFact: 'Fact',
      scopeGlobal: 'Global',
      scopeWorkspace: 'Workspace',
      emptyTitle: 'Memory is empty',
      emptyBody: 'Keep talking to the assistant. After each session it records what was done, where things stand, and what to remember about you.',
      loadFailed: 'Could not load memory.',
      retry: 'Retry',
      loading: 'Loading memory…',
      sessionsCount: '{count} sessions',
      noteCount: '{count} notes',
      lastActivity: 'Last active {time}',
      justNow: 'just now',
      minutesAgo: '{n} min ago',
      hoursAgo: '{n} h ago',
      daysAgo: '{n} d ago',
      profileQueued: 'Profile refinement queued.',
      noModel: 'No summary model configured; memory runs in heuristic mode.',
      noteSaved: 'Note saved.',
      noteFailed: 'Could not save the note.',
      noteDeleted: 'Note deleted.',
      genericError: 'Something went wrong.',
      imported: 'Imported',
      aiSummary: 'AI summary',
      basicSummary: 'Basic',
      workspaceDetails: 'Show workspace details',
      viewDetails: 'Show details',
      modelConfigured: '{provider} / {model}',
      sessionCountLabel: 'Sessions',
    }

    const ZH = {
      panel: '记忆',
      title: '记忆',
      subtitle: '{sessions} 个会话 · {workspaces} 个工作区 · 画像置信度 {confidence}%',
      refresh: '刷新',
      refine: '整理画像',
      briefTitle: 'AI 总结',
      briefBadge: 'AI',
      briefMeta: '基于 {sessions} 个会话 · {time}更新',
      briefRegenerate: '重新生成',
      briefQueued: '正在重新生成 AI 总结…',
      generating: '生成中…',
      activityStrip: '昨天 {yesterday} · 近 7 天 {week}',
      focus: '最近在做',
      nextAction: '下一步',
      blocker: '当前卡点',
      longBlocker: '长期卡点',
      noNext: '暂无明确下一步',
      noBlocker: '暂无记录到反复出现的卡点',
      focusIn: '于 {workspace}',
      profile: '用户画像',
      confidence: '置信度 {value}%',
      updated: '{time}更新',
      noProfile: '还没有学习到画像。继续对话，记忆会逐渐增长。',
      style: '沟通风格',
      technical: '技术背景',
      preferences: '偏好',
      painPoints: '已知难点',
      goals: '目标',
      habits: '工作习惯',
      moreProfile: '更多画像细节',
      stats: '统计',
      workspaces: '工作区',
      sessionsLabel: '会话',
      summarized: '已总结',
      pending: '待总结',
      modelCalls: '模型调用',
      dataDir: '数据目录',
      modelRoute: '总结模型',
      routeUnavailable: '不可用 —— 启发式模式',
      yesterday: '昨天',
      last7days: '最近 7 天',
      nextSteps: '下一步',
      progress: '已完成',
      topics: '话题',
      recentSessions: '最近会话',
      workspaceNotes: '工作区笔记',
      globalNotes: '笔记',
      notesLabel: '笔记',
      globalRecent: '最近动态',
      noWorkspace: '还没有工作区记忆。',
      noYesterday: '昨天没有记录。',
      noWeek: '最近 7 天没有记录。',
      noNotes: '还没有笔记。',
      addNote: '添加笔记',
      notePlaceholder: '写一条之后的会话应该知道的偏好、难点、目标或事实',
      noteKind: '类型',
      noteScope: '范围',
      chooseWorkspace: '工作区',
      save: '保存',
      saving: '保存中…',
      deleteNote: '删除笔记',
      kindPreference: '偏好',
      kindPainPoint: '难点',
      kindGoal: '目标',
      kindProgress: '进展',
      kindFact: '事实',
      scopeGlobal: '全局',
      scopeWorkspace: '工作区',
      emptyTitle: '记忆还是空的',
      emptyBody: '继续和助手对话即可。每次会话结束后，它会记录做了什么、进行到哪，以及关于你的画像。',
      loadFailed: '无法加载记忆。',
      retry: '重试',
      loading: '正在加载记忆…',
      sessionsCount: '{count} 个会话',
      noteCount: '{count} 条笔记',
      lastActivity: '最近活动 {time}',
      justNow: '刚刚',
      minutesAgo: '{n} 分钟前',
      hoursAgo: '{n} 小时前',
      daysAgo: '{n} 天前',
      profileQueued: '已提交画像整理，稍后会更新。',
      noModel: '没有配置总结模型，记忆以启发式模式运行。',
      noteSaved: '笔记已保存。',
      noteFailed: '笔记保存失败。',
      noteDeleted: '笔记已删除。',
      genericError: '操作失败。',
      imported: '历史导入',
      aiSummary: 'AI 总结',
      basicSummary: '基础总结',
      workspaceDetails: '展开工作区详情',
      viewDetails: '展开明细',
      modelConfigured: '{provider} / {model}',
      sessionCountLabel: '会话数',
    }

    function interpolate(text, params) {
      let out = String(text ?? '')
      if (params !== null && typeof params === 'object') {
        for (const [key, value] of Object.entries(params)) out = out.split(`{${key}}`).join(String(value))
      }
      return out
    }

    function translate(key, params) {
      const dict = localeIsChinese() ? ZH : EN
      return interpolate(dict[key] ?? EN[key] ?? key, params)
    }

    function localeIsChinese() {
      try {
        return typeof document !== 'undefined' && /^zh/i.test(document.documentElement.lang || navigator.language || '')
      } catch {
        return false
      }
    }

    function relative(t, ts) {
      if (!Number.isFinite(ts)) return ''
      const minutes = Math.max(0, Math.floor((Date.now() - ts) / 60000))
      if (minutes < 2) return t('justNow')
      if (minutes < 60) return t('minutesAgo', { n: minutes })
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return t('hoursAgo', { n: hours })
      return t('daysAgo', { n: Math.floor(hours / 24) })
    }

    function formatDateTime(ts) {
      if (!Number.isFinite(ts)) return ''
      const d = new Date(ts)
      const pad = (value) => String(value).padStart(2, '0')
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
    }

    const tokens = {
      bg: 'var(--dsw-alias-bg-base)',
      card: 'var(--dsw-alias-bg-layer-1)',
      inset: 'var(--dsw-alias-bg-layer-2)',
      border: 'var(--dsw-alias-border-l1)',
      borderStrong: 'var(--dsw-alias-border-l2)',
      text: 'var(--dsw-alias-label-primary)',
      muted: 'var(--dsw-alias-label-secondary)',
      brand: 'var(--dsw-alias-brand-primary)',
      error: 'var(--dsw-alias-state-error-primary)',
      success: 'var(--dsw-alias-state-success-primary)',
      warn: 'var(--dsw-alias-state-warn-primary)',
    }

    const clamp = (lines) => ({
      display: '-webkit-box',
      WebkitLineClamp: String(lines),
      WebkitBoxOrient: 'vertical',
      overflow: 'hidden',
    })

    const styles = {
      page: {
        width: '100%',
        height: '100%',
        minWidth: 0,
        minHeight: 0,
        overflow: 'auto',
        scrollbarGutter: 'stable',
        background: tokens.bg,
        color: tokens.text,
        fontSize: 14,
        lineHeight: 1.6,
        boxSizing: 'border-box',
      },
      content: {
        maxWidth: 960,
        margin: '0 auto',
        padding: '28px clamp(20px, 4vw, 48px) 48px',
        boxSizing: 'border-box',
      },
      header: {
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: 16,
        marginBottom: 20,
      },
      title: { margin: 0, fontSize: 20, lineHeight: '28px', fontWeight: 500 },
      subtitle: { margin: '6px 0 0', color: tokens.muted, fontSize: 13 },
      headerActions: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
      button: {
        appearance: 'none',
        border: `1px solid ${tokens.border}`,
        background: tokens.inset,
        color: tokens.text,
        borderRadius: 8,
        padding: '5px 11px',
        fontSize: 13,
        lineHeight: '20px',
        cursor: 'pointer',
        fontFamily: 'inherit',
      },
      primaryButton: {
        appearance: 'none',
        border: `1px solid ${tokens.brand}`,
        background: tokens.brand,
        color: '#fff',
        borderRadius: 8,
        padding: '5px 11px',
        fontSize: 13,
        lineHeight: '20px',
        cursor: 'pointer',
        fontFamily: 'inherit',
      },
      dangerButton: {
        appearance: 'none',
        border: 'none',
        background: 'transparent',
        color: tokens.error,
        borderRadius: 6,
        padding: '0 4px',
        fontSize: 13,
        lineHeight: '18px',
        cursor: 'pointer',
        fontFamily: 'inherit',
      },
      grid: {
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
        gap: 14,
        marginBottom: 14,
      },
      card: {
        background: tokens.card,
        border: `1px solid ${tokens.border}`,
        borderRadius: 12,
        padding: '14px 16px',
        boxSizing: 'border-box',
        minWidth: 0,
      },
      briefCard: {
        background: tokens.card,
        border: `1px solid ${tokens.border}`,
        borderLeft: `3px solid ${tokens.brand}`,
        borderRadius: 12,
        padding: '14px 18px',
        boxSizing: 'border-box',
        marginBottom: 14,
      },
      aiBadge: {
        display: 'inline-block',
        borderRadius: 6,
        padding: '1px 7px',
        fontSize: 11,
        fontWeight: 600,
        color: tokens.brand,
        border: `1px solid ${tokens.brand}`,
        lineHeight: '16px',
      },
      cardTitle: {
        margin: '0 0 8px',
        fontSize: 14,
        fontWeight: 600,
        display: 'flex',
        alignItems: 'baseline',
        justifyContent: 'space-between',
        gap: 8,
        flexWrap: 'wrap',
      },
      sectionTitle: { margin: '24px 0 10px', fontSize: 15, fontWeight: 600 },
      muted: { color: tokens.muted, fontSize: 13 },
      small: { color: tokens.muted, fontSize: 12 },
      tiny: { color: tokens.muted, fontSize: 11 },
      chips: { display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 },
      chip: {
        display: 'inline-block',
        background: tokens.inset,
        border: `1px solid ${tokens.border}`,
        borderRadius: 999,
        padding: '0 8px',
        fontSize: 11,
        lineHeight: '18px',
        color: tokens.muted,
        maxWidth: '100%',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      badge: {
        display: 'inline-block',
        borderRadius: 999,
        padding: '0 7px',
        fontSize: 10,
        lineHeight: '16px',
        color: tokens.muted,
        border: `1px solid ${tokens.border}`,
        whiteSpace: 'nowrap',
      },
      aiBadgeSmall: {
        display: 'inline-block',
        borderRadius: 999,
        padding: '0 7px',
        fontSize: 10,
        lineHeight: '16px',
        color: tokens.brand,
        border: `1px solid ${tokens.brand}`,
        whiteSpace: 'nowrap',
      },
      briefGrid: {
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
        gap: 12,
        marginTop: 12,
      },
      briefFocus: { fontSize: 15, lineHeight: 1.55, marginTop: 10, ...clamp(2) },
      fieldLabel: { fontSize: 11, color: tokens.muted, marginBottom: 2 },
      fieldText: { fontSize: 13, lineHeight: 1.5 },
      expandable: {
        marginTop: 10,
        borderTop: `1px solid ${tokens.border}`,
        paddingTop: 8,
      },
      summary: {
        cursor: 'pointer',
        color: tokens.brand,
        fontSize: 12,
        userSelect: 'none',
        listStyle: 'none',
      },
      expandBody: { marginTop: 10 },
      list: { margin: '6px 0 0', padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 8 },
      sessionRow: {
        borderTop: `1px solid ${tokens.border}`,
        paddingTop: 8,
        marginTop: 8,
        minWidth: 0,
      },
      sessionHead: {
        display: 'flex',
        alignItems: 'baseline',
        justifyContent: 'space-between',
        gap: 8,
        flexWrap: 'wrap',
      },
      sessionTitle: { fontWeight: 500, fontSize: 13, wordBreak: 'break-word' },
      sessionSummary: { marginTop: 3, color: tokens.muted, fontSize: 12, lineHeight: 1.5 },
      bulletList: { margin: '4px 0 0', paddingLeft: 18, color: tokens.muted, fontSize: 12 },
      noteRow: {
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: 8,
        padding: '5px 0',
        borderTop: `1px solid ${tokens.border}`,
      },
      noteText: { minWidth: 0, wordBreak: 'break-word', fontSize: 12.5 },
      form: { display: 'flex', flexDirection: 'column', gap: 8 },
      formRow: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' },
      input: {
        width: '100%',
        minHeight: 64,
        resize: 'vertical',
        border: `1px solid ${tokens.border}`,
        background: tokens.bg,
        color: tokens.text,
        borderRadius: 8,
        padding: '7px 9px',
        fontSize: 13,
        lineHeight: 1.5,
        boxSizing: 'border-box',
        fontFamily: 'inherit',
      },
      select: {
        border: `1px solid ${tokens.border}`,
        background: tokens.bg,
        color: tokens.text,
        borderRadius: 7,
        padding: '3px 6px',
        fontSize: 12,
        fontFamily: 'inherit',
      },
      toast: { marginBottom: 12, fontSize: 12, color: tokens.muted, minHeight: 16 },
      empty: {
        background: tokens.card,
        border: `1px dashed ${tokens.borderStrong}`,
        borderRadius: 12,
        padding: '28px 24px',
        textAlign: 'center',
        color: tokens.muted,
      },
      errorBox: {
        border: `1px solid ${tokens.error}`,
        color: tokens.error,
        borderRadius: 12,
        padding: '16px 18px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        flexWrap: 'wrap',
      },
      kv: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '10px 12px', marginTop: 6 },
      kvLabel: { fontSize: 11, color: tokens.muted },
      kvValue: { fontSize: 16, fontWeight: 600, marginTop: 1 },
      path: { fontSize: 11, color: tokens.muted, wordBreak: 'break-all', marginTop: 1 },
    }

    function factTexts(items) {
      return (Array.isArray(items) ? items : [])
        .map(item => (typeof item === 'string' ? item : item !== null && typeof item === 'object' ? item.text : ''))
        .filter(text => typeof text === 'string' && text.trim() !== '')
    }

    function ChipRow({ items, max = 6 }) {
      const texts = (Array.isArray(items) ? items : [])
        .filter(item => typeof item === 'string' && item.trim() !== '')
        .slice(0, max)
      if (texts.length === 0) return null
      return h('div', { style: styles.chips }, texts.map((text, index) => h('span', { key: index, style: styles.chip, title: text }, text)))
    }

    function Expandable({ label, children }) {
      return h('details', { style: styles.expandable },
        h('summary', { style: styles.summary }, label),
        h('div', { style: styles.expandBody }, children),
      )
    }

    function BriefList({ label, items, empty }) {
      const list = Array.isArray(items) ? items.filter(item => typeof item === 'string' && item.trim() !== '').slice(0, 2) : []
      return h('div', { style: { minWidth: 0 } },
        h('div', { style: styles.fieldLabel }, label),
        list.length === 0
          ? h('div', { style: { ...styles.fieldText, color: tokens.muted } }, empty)
          : list.map((item, index) => h('div', { key: index, style: { display: 'flex', gap: 6, alignItems: 'flex-start', minWidth: 0 } },
            h('span', { style: { color: tokens.muted, flex: 'none', lineHeight: '20px' } }, '•'),
            h('span', { style: { ...styles.fieldText, ...clamp(1), minWidth: 0 } }, item),
          )),
      )
    }

    function AiBriefCard({ t, brief, onRegenerate, refreshing, activity }) {
      return h('div', { style: styles.briefCard },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
          h('span', { style: styles.aiBadge }, t('briefBadge')),
          h('span', { style: { fontSize: 14, fontWeight: 600 } }, t('briefTitle')),
          h('span', { style: styles.small }, t('briefMeta', { sessions: brief.sessionCount ?? 0, time: relative(t, brief.updatedAt) })),
          onRegenerate
            ? h('button', {
              type: 'button',
              style: { ...styles.button, marginLeft: 'auto', fontSize: 11, padding: '2px 8px', lineHeight: '18px' },
              disabled: refreshing === true,
              onClick: onRegenerate,
            }, refreshing === true ? t('generating') : t('briefRegenerate'))
            : null,
        ),
        brief.headline ? h('div', { style: { ...styles.tiny, marginTop: 8 } }, brief.headline) : null,
        brief.focus ? h('div', { style: styles.briefFocus }, brief.focus) : null,
        brief.focusWorkspace
          ? h('div', { style: styles.tiny, marginTop: 4 },
            `${t('focusIn', { workspace: brief.focusWorkspace })}${brief.focusTitle ? ` · ${brief.focusTitle}` : ''}`)
          : null,
        h('div', { style: styles.briefGrid },
          h(BriefList, { label: t('nextAction'), items: brief.nextSteps, empty: t('noNext') }),
          h(BriefList, {
            label: brief.blockersSource === 'profile' ? t('longBlocker') : t('blocker'),
            items: brief.blockers,
            empty: t('noBlocker'),
          }),
        ),
        h(ChipRow, { items: brief.topics }),
        activity
          ? h('div', { style: { ...styles.tiny, marginTop: 8 } },
            t('activityStrip', { yesterday: activity.yesterday ?? 0, week: activity.week ?? 0 }))
          : null,
      )
    }

    function FactSection({ title, items }) {
      const texts = factTexts(items)
      if (texts.length === 0) return null
      return h('div', { style: { marginTop: 8 } },
        h('div', { style: styles.kvLabel }, title),
        h('ul', { style: styles.bulletList }, texts.map((text, index) => h('li', { key: index }, text))),
      )
    }

    function ProfileCard({ t, profile }) {
      const preferences = factTexts(profile?.preferences)
      const painPoints = factTexts(profile?.painPoints)
      return h('div', { style: styles.card },
        h('div', { style: styles.cardTitle },
          h('span', null, t('profile')),
          h('span', { style: styles.small },
            `${t('confidence', { value: Math.round((Number.isFinite(profile?.confidence) ? profile.confidence : 0) * 100) })}`
            + (profile?.updatedAt ? ` · ${relative(t, profile.updatedAt)}` : ''),
          ),
        ),
        profile?.summary
          ? h('div', { style: { ...styles.muted, ...clamp(3) } }, profile.summary)
          : h('div', { style: styles.muted }, t('noProfile')),
        h(ChipRow, { items: preferences, max: 3 }),
        h(Expandable, { label: t('moreProfile') },
          profile?.communicationStyle ? h('div', { style: { ...styles.small, marginBottom: 4 } }, `${t('style')}: ${profile.communicationStyle}`) : null,
          profile?.technicalLevel ? h('div', { style: { ...styles.small, marginBottom: 4 } }, `${t('technical')}: ${profile.technicalLevel}`) : null,
          h(FactSection, { title: t('preferences'), items: preferences }),
          h(FactSection, { title: t('painPoints'), items: painPoints }),
          h(FactSection, { title: t('goals'), items: factTexts(profile?.goals) }),
          h(FactSection, { title: t('habits'), items: factTexts(profile?.workHabits) }),
        ),
      )
    }

    function StatsCard({ t, snapshot }) {
      const stats = snapshot.stats ?? {}
      const route = snapshot.route
      return h('div', { style: styles.card },
        h('div', { style: styles.cardTitle }, h('span', null, t('stats'))),
        h('div', { style: styles.kv },
          h('div', null, h('div', { style: styles.kvLabel }, t('sessionsLabel')), h('div', { style: styles.kvValue }, String(stats.sessions ?? 0))),
          h('div', null, h('div', { style: styles.kvLabel }, t('workspaces')), h('div', { style: styles.kvValue }, String(stats.workspaces ?? 0))),
          h('div', null, h('div', { style: styles.kvLabel }, t('summarized')), h('div', { style: styles.kvValue }, String(stats.summarized ?? 0))),
          h('div', null, h('div', { style: styles.kvLabel }, t('modelCalls')), h('div', { style: styles.kvValue }, String(stats.llmCalls ?? 0))),
          h('div', null, h('div', { style: styles.kvLabel }, t('notesLabel')), h('div', { style: styles.kvValue }, String(stats.notes ?? 0))),
          h('div', null, h('div', { style: styles.kvLabel }, t('pending')), h('div', { style: styles.kvValue }, String(stats.pending ?? 0))),
        ),
        h('div', { style: { marginTop: 10, display: 'flex', flexDirection: 'column', gap: 2 } },
          h('div', { style: styles.tiny, title: snapshot.dataDir }, `${t('dataDir')}: ${snapshot.dataDir || '—'}`),
          h('div', { style: styles.tiny }, `${t('modelRoute')}: ${route ? t('modelConfigured', { provider: route.provider, model: route.model }) : t('routeUnavailable')}`),
        ),
      )
    }

    function digestBadge(t, session) {
      if (session?.digest === 'llm') return h('span', { style: styles.aiBadgeSmall }, t('aiSummary'))
      if (session?.digest === 'heuristic') return h('span', { style: styles.badge }, t('basicSummary'))
      if (session?.backfilled) return h('span', { style: styles.badge }, t('imported'))
      return h('span', { style: styles.badge }, t('pending'))
    }

    function SessionRow({ t, session, showTopics = false }) {
      const summary = session.statusLine || session.summary || ''
      return h('div', { style: styles.sessionRow },
        h('div', { style: styles.sessionHead },
          h('span', { style: styles.sessionTitle }, session.title || t('sessionCountLabel')),
          h('span', { style: styles.tiny }, `${formatDateTime(session.when)} · ${relative(t, session.when)}`),
        ),
        summary !== '' ? h('div', { style: { ...styles.sessionSummary, ...clamp(2) } }, summary) : null,
        h('div', { style: { marginTop: 4, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
          digestBadge(t, session),
          showTopics ? h(ChipRow, { items: session.topics, max: 3 }) : null,
        ),
      )
    }

    function WorkspaceCard({ t, workspace, onDeleteNote }) {
      const recent = Array.isArray(workspace.recentSessions) ? workspace.recentSessions : []
      const latest = recent[0]
      const week = workspace.week ?? { count: 0, topics: [], nextSteps: [], sessions: [] }
      const yesterday = workspace.yesterday ?? { count: 0, sessions: [], nextSteps: [] }
      const current = workspace.current
      const notes = Array.isArray(workspace.notes) ? workspace.notes : []
      const nextSteps = Array.isArray(week.nextSteps) && week.nextSteps.length > 0
        ? week.nextSteps
        : Array.isArray(current?.nextSteps) ? current.nextSteps : []
      const latestText = latest?.statusLine || latest?.summary || ''
      return h('div', { style: styles.card },
        h('div', { style: styles.cardTitle },
          h('span', null, workspace.title || workspace.path),
          h('span', { style: styles.small }, t('lastActivity', { time: relative(t, workspace.lastSeenAt) })),
        ),
        h('div', { style: styles.path }, workspace.path),
        h('div', { style: styles.small, marginTop: 4 },
          `${t('sessionsCount', { count: workspace.sessionCount ?? 0 })} · ${t('last7days')} ${week.count ?? 0} · ${t('noteCount', { count: notes.length })}`,
        ),
        latest
          ? h('div', { style: { marginTop: 10 } },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 3 } },
              h('span', { style: styles.sessionTitle }, latest.title || t('recentSessions')),
              digestBadge(t, latest),
              h('span', { style: styles.tiny }, `${formatDateTime(latest.when)}`),
            ),
            latestText !== '' ? h('div', { style: { ...styles.sessionSummary, ...clamp(2) } }, latestText) : null,
          )
          : h('div', { style: { ...styles.small, marginTop: 8 } }, t('noWorkspace')),
        h(ChipRow, { items: week.topics, max: 5 }),
        h(Expandable, { label: t('workspaceDetails') },
          nextSteps.length > 0
            ? h('div', null,
              h('div', { style: styles.kvLabel }, t('nextSteps')),
              h('ul', { style: styles.bulletList }, nextSteps.slice(0, 3).map((step, index) => h('li', { key: index }, step))),
            )
            : null,
          h('div', { style: { marginTop: 10 } },
            h('div', { style: styles.kvLabel }, t('yesterday')),
            yesterday.count > 0
              ? h('div', null, yesterday.sessions.slice(0, 3).map(session => h(SessionRow, { key: session.id, t, session })))
              : h('div', { style: styles.small }, t('noYesterday')),
          ),
          h('div', { style: { marginTop: 10 } },
            h('div', { style: styles.kvLabel }, t('recentSessions')),
            recent.length > 0
              ? h('div', null, recent.slice(0, 4).map(session => h(SessionRow, { key: session.id, t, session, showTopics: true })))
              : h('div', { style: styles.small }, t('noWeek')),
          ),
          notes.length > 0
            ? h('div', { style: { marginTop: 10 } },
              h('div', { style: styles.kvLabel }, t('workspaceNotes')),
              notes.map(note => h('div', { key: note.id, style: styles.noteRow },
                h('div', { style: styles.noteText }, h('span', { style: styles.tiny }, `[${noteKindLabel(t, note.kind)}] `), note.text),
                h('button', {
                  type: 'button',
                  style: styles.dangerButton,
                  title: t('deleteNote'),
                  onClick: () => onDeleteNote(note),
                }, '×'),
              )),
            )
            : null,
        ),
      )
    }

    function noteKindLabel(t, kind) {
      if (kind === 'preference') return t('kindPreference')
      if (kind === 'pain-point') return t('kindPainPoint')
      if (kind === 'goal') return t('kindGoal')
      if (kind === 'progress') return t('kindProgress')
      return t('kindFact')
    }

    function NoteForm({ t, workspaces, onSaved, onError }) {
      const [text, setText] = useState('')
      const [kind, setKind] = useState('fact')
      const [scope, setScope] = useState(workspaces.length > 0 ? 'workspace' : 'global')
      const [workspaceKey, setWorkspaceKey] = useState(workspaces.length > 0 ? workspaces[0].key : '')
      const [busy, setBusy] = useState(false)

      const submit = async (event) => {
        event.preventDefault()
        if (text.trim() === '' || busy) return
        setBusy(true)
        try {
          const payload = { action: 'add-note', text, kind, scope }
          if (scope === 'workspace' && workspaceKey !== '') payload.workspace = workspaceKey
          const response = await fetch(ROUTE, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          })
          const data = await response.json().catch(() => ({}))
          if (!response.ok || data.ok !== true) throw new Error(data.error || 'failed')
          setText('')
          onSaved(data.snapshot, t('noteSaved'))
        } catch {
          onError(t('noteFailed'))
        } finally {
          setBusy(false)
        }
      }

      return h('form', { style: styles.form, onSubmit: submit },
        h('textarea', {
          style: styles.input,
          value: text,
          maxLength: 800,
          placeholder: t('notePlaceholder'),
          onChange: event => setText(event.target.value),
          'aria-label': t('addNote'),
        }),
        h('div', { style: styles.formRow },
          h('label', { style: styles.tiny }, `${t('noteKind')} `,
            h('select', { style: styles.select, value: kind, onChange: event => setKind(event.target.value) },
              h('option', { value: 'fact' }, t('kindFact')),
              h('option', { value: 'preference' }, t('kindPreference')),
              h('option', { value: 'pain-point' }, t('kindPainPoint')),
              h('option', { value: 'goal' }, t('kindGoal')),
              h('option', { value: 'progress' }, t('kindProgress')),
            ),
          ),
          h('label', { style: styles.tiny }, `${t('noteScope')} `,
            h('select', { style: styles.select, value: scope, onChange: event => setScope(event.target.value) },
              workspaces.length > 0 ? h('option', { value: 'workspace' }, t('scopeWorkspace')) : null,
              h('option', { value: 'global' }, t('scopeGlobal')),
            ),
          ),
          scope === 'workspace' && workspaces.length > 0
            ? h('label', { style: styles.tiny }, `${t('chooseWorkspace')} `,
              h('select', {
                style: styles.select,
                value: workspaceKey,
                onChange: event => setWorkspaceKey(event.target.value),
              }, workspaces.map(workspace => h('option', { key: workspace.key, value: workspace.key }, workspace.title || workspace.path))),
            )
            : null,
          h('button', { type: 'submit', style: styles.primaryButton, disabled: busy || text.trim() === '' }, busy ? t('saving') : t('save')),
        ),
      )
    }

    function NotesCard({ t, snapshot, onDeleteNote, onSavedNote, onError }) {
      const notes = Array.isArray(snapshot.global?.notes) ? snapshot.global.notes : []
      return h('div', { style: styles.card },
        h('div', { style: styles.cardTitle },
          h('span', null, t('globalNotes')),
          h('span', { style: styles.small }, t('noteCount', { count: notes.length })),
        ),
        notes.length === 0
          ? h('div', { style: styles.small }, t('noNotes'))
          : notes.map(note => h('div', { key: note.id, style: styles.noteRow },
            h('div', { style: styles.noteText }, h('span', { style: styles.tiny }, `[${noteKindLabel(t, note.kind)}] `), note.text),
            h('button', {
              type: 'button',
              style: styles.dangerButton,
              title: t('deleteNote'),
              onClick: () => onDeleteNote(note),
            }, '×'),
          )),
        h(Expandable, { label: `+ ${t('addNote')}` },
          h(NoteForm, { t, workspaces: snapshot.workspaces ?? [], onSaved: onSavedNote, onError }),
        ),
      )
    }

    function ActivityCard({ t, snapshot }) {
      const yesterday = snapshot.global?.yesterday ?? { count: 0, sessions: [] }
      const week = snapshot.global?.week ?? { count: 0, sessions: [] }
      const topics = []
      for (const session of week.sessions ?? []) for (const topic of session.topics ?? []) if (!topics.includes(topic)) topics.push(topic)
      return h('div', { style: styles.card },
        h('div', { style: styles.cardTitle },
          h('span', null, t('globalRecent')),
          h('span', { style: styles.small },
            `${t('yesterday')}: ${yesterday.count ?? 0} · ${t('last7days')}: ${week.count ?? 0}`),
        ),
        h(ChipRow, { items: topics, max: 6 }),
        h(Expandable, { label: t('viewDetails') },
          h('div', { style: { marginTop: 6 } },
            h('div', { style: styles.kvLabel }, t('yesterday')),
            yesterday.count > 0
              ? h('div', null, yesterday.sessions.slice(0, 3).map(session => h(SessionRow, { key: session.id, t, session })))
              : h('div', { style: styles.small }, t('noYesterday')),
          ),
          h('div', { style: { marginTop: 10 } },
            h('div', { style: styles.kvLabel }, t('last7days')),
            week.count > 0
              ? h('div', null, week.sessions.slice(0, 5).map(session => h(SessionRow, { key: session.id, t, session, showTopics: true })))
              : h('div', { style: styles.small }, t('noWeek')),
          ),
        ),
      )
    }

    function MemoryPage(props) {
      const t = typeof props?.t === 'function' ? props.t : translate
      const [snapshot, setSnapshot] = useState(null)
      const [error, setError] = useState('')
      const [loading, setLoading] = useState(true)
      const [toast, setToast] = useState('')

      const load = useCallback(async () => {
        try {
          const response = await fetch(ROUTE, { headers: { accept: 'application/json' }, cache: 'no-store' })
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          setSnapshot(await response.json())
          setError('')
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure))
        } finally {
          setLoading(false)
        }
      }, [])

      useEffect(() => {
        void load()
        const onFocus = () => { void load() }
        window.addEventListener('focus', onFocus)
        return () => window.removeEventListener('focus', onFocus)
      }, [load])

      useEffect(() => {
        if (toast === '') return undefined
        const timer = setTimeout(() => setToast(''), 5000)
        return () => clearTimeout(timer)
      }, [toast])

      const deleteNote = useCallback(async (note) => {
        if (!note || typeof note.id !== 'string') return
        try {
          const response = await fetch(ROUTE, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'delete-note', id: note.id }),
          })
          const data = await response.json().catch(() => ({}))
          if (!response.ok || data.ok !== true) throw new Error(data.error || 'failed')
          if (data.snapshot) setSnapshot(data.snapshot)
          setToast(t('noteDeleted'))
        } catch {
          setToast(t('noteFailed'))
        }
      }, [t])

      const refine = useCallback(async () => {
        try {
          const response = await fetch(ROUTE, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'refresh-profile' }),
          })
          const data = await response.json().catch(() => ({}))
          if (data.snapshot) setSnapshot(data.snapshot)
          const accepted = data.ok === true && data.refreshing === true
          setToast(accepted ? t('profileQueued') : t('noModel'))
          if (accepted) setTimeout(() => { void load() }, 4000)
        } catch {
          setToast(t('noteFailed'))
        }
      }, [load, t])

      const regenerateBrief = useCallback(async () => {
        try {
          const response = await fetch(ROUTE, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'refresh-brief' }),
          })
          const data = await response.json().catch(() => ({}))
          if (data.snapshot) setSnapshot(data.snapshot)
          const accepted = data.ok === true && data.refreshing === true
          setToast(accepted ? t('briefQueued') : t('noModel'))
          if (accepted) setTimeout(() => { void load() }, 4000)
        } catch {
          setToast(t('noteFailed'))
        }
      }, [load, t])

      const onNoteSaved = useCallback((next, message) => {
        if (next) setSnapshot(next)
        setToast(message ?? '')
      }, [])

      const onError = useCallback((message) => setToast(message ?? t('genericError')), [t])

      const stats = snapshot?.stats ?? {}
      const workspaces = Array.isArray(snapshot?.workspaces) ? snapshot.workspaces : []
      const profile = snapshot?.profile ?? {}
      const brief = snapshot?.aiBrief ?? null
      const hasAny = snapshot !== null && ((stats.sessions ?? 0) > 0 || workspaces.length > 0)

      if (loading && snapshot === null) {
        return h('div', { style: styles.page }, h('div', { style: styles.content }, h('div', { style: styles.empty }, t('loading'))))
      }
      if (error !== '' && snapshot === null) {
        return h('div', { style: styles.page }, h('div', { style: styles.content },
          h('div', { style: styles.errorBox },
            h('span', null, `${t('loadFailed')} (${error})`),
            h('button', { type: 'button', style: styles.button, onClick: () => { setLoading(true); void load() } }, t('retry')),
          ),
        ))
      }

      return h('div', { style: styles.page },
        h('div', { style: styles.content },
          h('header', { style: styles.header },
            h('div', null,
              h('h1', { style: styles.title }, t('title')),
              h('p', { style: styles.subtitle },
                t('subtitle', {
                  sessions: stats.sessions ?? 0,
                  workspaces: stats.workspaces ?? 0,
                  confidence: Math.round((Number.isFinite(profile.confidence) ? profile.confidence : 0) * 100),
                }),
              ),
            ),
            h('div', { style: styles.headerActions },
              h('button', { type: 'button', style: styles.button, onClick: () => { setLoading(true); void load() } }, t('refresh')),
              h('button', { type: 'button', style: styles.primaryButton, onClick: () => { void refine() } }, t('refine')),
            ),
          ),
          toast !== '' ? h('div', { role: 'status', style: styles.toast }, toast) : null,
          hasAny
            ? h('div', null,
              brief
                ? h(AiBriefCard, {
                  t,
                  brief,
                  onRegenerate: regenerateBrief,
                  refreshing: snapshot.briefRefreshing === true,
                  activity: {
                    yesterday: snapshot.global?.yesterday?.count ?? 0,
                    week: snapshot.global?.week?.count ?? 0,
                  },
                })
                : null,
              h('div', { style: styles.grid },
                h(ProfileCard, { t, profile }),
                h(StatsCard, { t, snapshot }),
              ),
              workspaces.length > 0
                ? h('div', null,
                  h('h2', { style: styles.sectionTitle }, `${t('workspaces')} · ${workspaces.length}`),
                  h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
                    workspaces.map(workspace => h(WorkspaceCard, { key: workspace.key, t, workspace, onDeleteNote: deleteNote })),
                  ),
                )
                : null,
              h('div', { style: { ...styles.grid, marginTop: 20 } },
                h(ActivityCard, { t, snapshot }),
                h(NotesCard, { t, snapshot, onDeleteNote: deleteNote, onSavedNote: onNoteSaved, onError }),
              ),
            )
            : h('div', { style: styles.empty },
              h('div', { style: { fontWeight: 600, color: tokens.text, marginBottom: 6 } }, t('emptyTitle')),
              h('div', null, t('emptyBody')),
            ),
        ),
      )
    }

    function MemoryIcon(props) {
      const size = Number.isFinite(props?.size) ? props.size : 20
      const active = props?.active === true
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 36 36',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.7,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        style: { display: 'block', opacity: active ? 1 : 0.88 },
      },
        h('path', { d: 'M11 6.8h11.7a4.3 4.3 0 0 1 4.3 4.3v18.1H11z' }),
        h('path', { d: 'M11 6.8a3.1 3.1 0 0 0-3.1 3.1v17a3.1 3.1 0 0 0 3.1 3.1' }),
        h('path', { d: 'M14 12.4h8.4M14 17h6.2' }),
        h('circle', { cx: 20.4, cy: 23.2, r: 1.5, fill: 'currentColor', stroke: 'none' }),
        h('path', { d: 'M20.4 24.7v2.2' }),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en: EN, zh: ZH }), 'dsh-memory: dictionaries')
        const t = ctx.locale.bind(NS)
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: 'memory',
          locale: NS,
        }, MemoryPage))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: 'memory',
          order: 30,
          locale: NS,
          label: () => t('panel'),
        }, MemoryIcon))
      },
    }
  },
})
