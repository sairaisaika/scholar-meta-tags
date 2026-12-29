/** 文案：标签页 */
import type { Section } from './section.js'

export const tagPage = {
  tagTitle: { zh: '标签「{tag}」', en: 'Tag “{tag}”' },
  tagWorks: { zh: '{n} 篇作品', en: '{n} works' },
  tagNoWorks: { zh: '导出里还没有带这个标签的作品。', en: 'No work in the export carries this tag yet.' },
  tagScope: {
    zh: '这里只算有人提出过的标签（已成立、有争议、待定）。模型的建议不计票，不算在内——要看模型给一篇作品建议了什么，到那篇作品的页面上看。',
    en: 'Only tags that a person has proposed are counted here (accepted, disputed or pending). Model suggestions are not votes and are not included — open a work\'s own page to see what a model suggested for it.',
  },
  tagBinding: { zh: '编辑层绑定：{topic}', en: 'Editor binding: {topic}' },
  tagLadder: { zh: '这批作品能画到哪一级', en: 'What these works can show' },
  tagFrames: { zh: 'frame', en: 'Frames' },
  tagFramesNone: { zh: '还没有能同框的数字行。', en: 'No numeric rows share a frame yet.' },
  backHome: { zh: '返回入口', en: 'Back to start' },
} satisfies Section
