import { afterEach, describe, expect, it } from 'vitest'
import type { WishlistDto } from '@staynest/shared'
import { WISHLIST_MAX } from '../src/modules/wishlist/service'
import { NOW, testApp } from './helpers'

type Built = Awaited<ReturnType<typeof testApp>>
let built: Built | undefined
afterEach(async () => {
  await built?.app.close()
  built = undefined
})

async function setup() {
  built = await testApp()
  const user = (await built.authRepo.createUser({ email: 'asha@example.com', name: 'Asha', passwordHash: 'unused' }))!
  await built.authRepo.markEmailVerified(user.id, NOW)
  const auth = { authorization: `Bearer ${built.app.jwt.sign({ sub: user.id, role: 'guest' })}` }
  const call = (method: 'GET' | 'PUT' | 'DELETE' | 'POST', url: string, payload?: object) =>
    built!.app.inject({ method, url: `/v1/wishlist${url}`, headers: auth, ...(payload ? { payload } : {}) })
  return { b: built, user, call }
}

describe('/v1/wishlist', () => {
  it('saves and removes stays, both safe to repeat', async () => {
    const { call } = await setup()
    expect((await call('PUT', '/3')).statusCode).toBe(204)
    expect((await call('PUT', '/3')).statusCode).toBe(204)
    expect((await call('PUT', '/1')).statusCode).toBe(204)
    const list = (await call('GET', '')).json<WishlistDto>()
    expect(list.items.map((i) => i.listingId).sort()).toEqual([1, 3])
    expect(list.items[0].listing).toMatchObject({ id: expect.any(Number), title: expect.any(String), pricePerNight: expect.anything() })

    expect((await call('DELETE', '/3')).statusCode).toBe(204)
    expect((await call('DELETE', '/3')).statusCode).toBe(204)
    expect((await call('GET', '')).json<WishlistDto>().items.map((i) => i.listingId)).toEqual([1])
  })

  it('refuses unknown listings and needs a signed-in user', async () => {
    const { b, call } = await setup()
    expect((await call('PUT', '/9999')).statusCode).toBe(404)
    expect((await call('PUT', '/abc')).statusCode).toBe(400)
    expect((await b.app.inject({ url: '/v1/wishlist' })).statusCode).toBe(401)
  })

  it('merges what the browser saved before sign-in, skipping duplicates and unknown ids', async () => {
    const { call } = await setup()
    await call('PUT', '/2')
    const res = await call('POST', '/merge', { listingIds: [2, 5, 5, 9999, 7] })
    expect(res.statusCode).toBe(200)
    expect(res.json<WishlistDto>().items.map((i) => i.listingId).sort((a, b) => a - b)).toEqual([2, 5, 7])
  })

  it('caps a wishlist at 500 stays', async () => {
    const { b, user, call } = await setup()
    for (let i = 0; i < WISHLIST_MAX; i++) b.wishlistRepo.items.push({ userId: user.id, listingId: 100_000 + i, addedAt: NOW })
    const res = await call('PUT', '/1')
    expect(res.statusCode).toBe(422)
    expect(res.json().error.code).toBe('WISHLIST_FULL')
  })
})
