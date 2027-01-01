// Keys are permanent. Use a new key for a new creative or campaign.
export const site = new URL('https://www.jellyfishai.cc/')
export const slots = {
  apimart: { placement: 'HOME-SPONSOR', advertiser: 'APIMart', campaign: 'sponsorship', creative: 'v1' },
  contact: { placement: 'HOME-CONTACT' },
  // banner1: { placement: 'HOME-BOTTOM', advertiser: 'acme', campaign: 'launch', creative: 'v1' },
  // logo1: { placement: 'HOME-SPONSOR', advertiser: 'acme', campaign: 'launch', creative: 'logo' },
}

export const links = {}
for (const language of ['en', 'zh', 'ja']) {
  for (const [key, path] of Object.entries({
    home: '', demo: 'images/sea-letter/canvas-walkthrough.mp4',
    project: 'docs/guide/first-project/', model: 'docs/guide/model-setup/',
  })) {
    const url = new URL(path, site)
    url.searchParams.set('utm_source', 'github')
    url.searchParams.set('utm_medium', 'readme')
    url.searchParams.set('utm_campaign', language + '-' + key)
    links[language + '-' + key] = { language, placement: 'README-' + key.toUpperCase(), url: url.href }
  }
  links[language + '-apimart'] = {
    ...slots.apimart, language, placement: 'README-SPONSOR', url: 'https://go.apimart.ai/gh-jellyfish',
  }
  // links[language + '-ad1'] = { ...slots.banner1, language, placement: 'README-TOP', url: 'https://example.org/' }
}
