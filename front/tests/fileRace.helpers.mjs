// 仅用于 file_media_access.py 的隔离实例。S12A_PYTHON 指向装有 boto3 的后端解释器。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { request as send } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'

const { S12A_FRONT: web, S12A_API: baseURL, S12A_PYTHON: python } = process.env
assert.match(baseURL, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
const suffix = baseURL.slice(-2)
assert.equal(web, 'http://127.0.0.1:412' + suffix)
export const run = randomUUID().slice(0, 8)

// 两个独立连接。以请求写完至响应头到达为窗口，不把排队和读取响应体计为重叠。
function client(method, path, payload) {
  return new Promise((resolve, reject) => {
    const body = payload && JSON.stringify(payload)
    let sent
    const req = send(baseURL + path, {
      method, agent: false,
      headers: body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {},
    }, async res => {
      const received = performance.now()
      let text = ''
      for await (const chunk of res.setEncoding('utf8')) text += chunk
      resolve({ method, path, sent, received, status: res.statusCode, result: JSON.parse(text) })
    })
    req.once('error', reject)
    req.once('finish', () => { sent = performance.now() })
    req.end(body)
  })
}

export async function race(left, right, delay = 0) {
  const results = await Promise.all([client(...left), sleep(delay).then(() => client(...right))])
  const overlap = Math.min(...results.map(r => r.received)) - Math.max(...results.map(r => r.sent))
  console.log(JSON.stringify({ run, results, overlap }))
  assert.ok(overlap > 0, '两次请求没有重叠')
  return results
}

export const objects = () => JSON.parse(execFileSync(python, ['-B', '-c', `
import boto3, json
s3 = boto3.client("s3", endpoint_url="http://127.0.0.1:392${suffix}", region_name="us-east-1",
                  aws_access_key_id="synthuser", aws_secret_access_key="synthpass")
print(json.dumps([row["Key"] for page in s3.get_paginator("list_objects_v2").paginate(Bucket="synth-files")
                  for row in page.get("Contents", [])]))
`], { encoding: 'utf8' }))
assert.ok(python, 'S12A_PYTHON required')
