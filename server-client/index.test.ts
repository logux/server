import { LoguxNotFoundError } from '@logux/actions'
import {
  type Action,
  type AnyAction,
  LoguxError,
  MemoryStore,
  type Message,
  type Meta,
  type ServerConnection,
  type TestLog,
  TestPair,
  TestTime
} from '@logux/core'
import { restoreAll, type Spy, spyOn } from 'nanospy'
import { setTimeout } from 'node:timers/promises'
import { afterEach, expect, it } from 'vitest'

import { FilteredNode } from '../filtered-node/index.js'
import {
  BaseServer,
  type BaseServerOptions,
  ResponseError,
  type ServerMeta
} from '../index.js'
import { ServerClient } from './index.js'

let destroyable: { destroy(): void }[] = []

function privateMethods(obj: object): any {
  return obj
}

class SlowStore extends MemoryStore {
  delay = 0

  override async add(entries: [AnyAction, Meta][]): Promise<(false | Meta)[]> {
    if (this.delay) await setTimeout(this.delay)
    return super.add(entries)
  }
}

function getPair(client: ServerClient): TestPair {
  return privateMethods(client.connection).pair
}

async function sendTo(client: ServerClient, msg: Message): Promise<void> {
  let pair = getPair(client)
  pair.right.send(msg)
  await pair.wait('right')
}

async function connect(
  client: ServerClient,
  nodeId: string = '10:uuid',
  details: object = {},
  synced: number = 0
): Promise<void> {
  await client.connection.connect()
  let protocol = client.node.localProtocol
  await sendTo(client, [
    'connect',
    protocol,
    nodeId,
    synced,
    { subprotocol: 1, ...details }
  ])
}

function createConnection(): ServerConnection {
  let pair = new TestPair()
  privateMethods(pair.left).ws = {
    _socket: {
      remoteAddress: '127.0.0.1'
    },
    upgradeReq: {
      headers: { 'user-agent': 'browser' }
    }
  }
  return pair.left as any
}

function createServer<ClientData extends object = object>(
  opts: Partial<BaseServerOptions> = {}
): BaseServer<{ locale: string }, TestLog<ServerMeta>, ClientData> {
  opts.subprotocol = 1
  opts.minSubprotocol = 1
  opts.time = new TestTime()

  let server = new BaseServer<
    { locale: string },
    TestLog<ServerMeta>,
    ClientData
  >({
    ...opts,
    minSubprotocol: 1,
    subprotocol: 1,
    time: new TestTime()
  })
  server.auth(() => true)
  server.on('preadd', (action, meta) => {
    meta.reasons.push('test')
  })

  destroyable.push(server)

  return server
}

function createReporter(opts: Partial<BaseServerOptions> = {}): {
  app: BaseServer<{ locale: string }, TestLog<ServerMeta>>
  names: string[]
  reports: [string, any][]
} {
  let names: string[] = []
  let reports: [string, any][] = []

  let app = createServer(opts)
  app.on('report', (name: string, details?: any) => {
    names.push(name)
    reports.push([name, details])
  })
  return { app, names, reports }
}

function createClient(app: BaseServer): ServerClient {
  let lastClient: number = ++privateMethods(app).lastClient
  let client = new ServerClient(app, createConnection(), lastClient)
  app.connected.set(`${lastClient}`, client)
  destroyable.push(client)
  return client
}

async function connectClient(
  server: BaseServer,
  nodeId = '10:uuid',
  synced = 0
): Promise<ServerClient> {
  let client = createClient(server)
  privateMethods(client.node).now = () => 0
  await connect(client, nodeId, {}, synced)
  return client
}

async function ready(client: ServerClient, added: number = 0): Promise<void> {
  sendTo(client, ['ready', added])
  await client.node.waitFor('synchronized')
  // The server sends its own `ready` only after the `synchronized` state
  await setTimeout(10)
}

function sent(client: ServerClient): Message[] {
  return getPair(client).leftSent
}

function sentNames(client: ServerClient): string[] {
  return sent(client).map(i => i[0])
}

// `logux/prepare` has its own tests, so other tests ignore it
function actions(client: ServerClient): Action[] {
  let received: Action[] = []
  sent(client).forEach(i => {
    if (i[0] === 'sync') {
      for (let j = 2; j < i.length; j += 2) {
        let action: Action = i[j] as any
        if (
          action.type !== 'logux/processed' &&
          action.type !== 'logux/prepare'
        ) {
          received.push(action)
        }
      }
    }
  })
  return received
}

function prepare(count: number, id: string, time: number): [object, object] {
  return [{ actions: count, type: 'logux/prepare' }, { id, time }]
}

afterEach(() => {
  restoreAll()
  destroyable.forEach(i => {
    i.destroy()
  })
  destroyable = []
})

it('uses server options', () => {
  let app = createServer({
    minSubprotocol: 1,
    ping: 8000,
    subprotocol: 1,
    timeout: 16000
  })
  app.nodeId = 'server:x'
  let client = new ServerClient(app, createConnection(), 1)

  expect(client.node.options.subprotocol).toEqual(1)
  expect(client.node.options.timeout).toEqual(16000)
  expect(client.node.options.ping).toEqual(8000)
  expect(client.node.localNodeId).toEqual('server:x')
})

it('saves connection', () => {
  let connection = createConnection()
  let client = new ServerClient(createServer(), connection, 1)
  expect(client.connection).toBe(connection)
})

it('uses string key', () => {
  let client = new ServerClient(createServer(), createConnection(), 1)
  expect(client.key).toEqual('1')
  expect(typeof client.key).toEqual('string')
})

it('has remote address shortcut', () => {
  let client = new ServerClient(createServer(), createConnection(), 1)
  expect(client.remoteAddress).toEqual('127.0.0.1')
})

it('has HTTP headers shortcut', () => {
  let client = new ServerClient(createServer(), createConnection(), 1)
  expect(client.httpHeaders['user-agent']).toEqual('browser')
})

it('has data for the whole connection', async () => {
  let app = createServer<{ session?: number }>()
  app.auth(({ client }) => {
    client.data.session = 1
    return true
  })
  let sessions: (number | undefined)[] = []
  app.on('disconnected', client => {
    sessions.push(client.data.session)
  })

  let client = createClient(app)
  expect(client.data).toEqual({})

  await connect(client, '10:uuid')
  expect(app.clientIds.get(client.clientId!)!.data).toEqual({ session: 1 })

  client.destroy()
  expect(sessions).toEqual([1])
})

it('has default remote address if ws param does not set', () => {
  let pair = new TestPair()
  let client = new ServerClient(createServer(), pair.left as any, 1)
  expect(client.remoteAddress).toEqual('127.0.0.1')
})

it('reports about connection', () => {
  let test = createReporter()
  let fired: string[] = []
  test.app.on('connected', client => {
    fired.push(client.key)
  })
  new ServerClient(test.app, createConnection(), 1)
  expect(test.reports).toEqual([
    [
      'connect',
      {
        connectionId: '1',
        ipAddress: '127.0.0.1'
      }
    ]
  ])
  expect(fired).toEqual(['1'])
})

it('removes itself on destroy', async () => {
  let test = createReporter()
  let disconnectedKeys: string[] = []
  test.app.on('disconnected', client => {
    disconnectedKeys.push(client.key)
  })
  let lastPulledReports = new Set()
  let pullNewReports = (): [string, any][] => {
    let reports = test.reports
    let result = reports.filter(x => !lastPulledReports.has(x))
    lastPulledReports = new Set(reports)
    return result
  }

  let client1 = createClient(test.app)
  let client2 = createClient(test.app)

  await client1.connection.connect()
  await client2.connection.connect()
  client1.node.remoteSubprotocol = 1
  client2.node.remoteSubprotocol = 1
  privateMethods(client1).auth('10:client1', {})
  privateMethods(client2).auth('10:client2', {})
  await setTimeout(1)
  expect(pullNewReports()).toMatchObject([
    ['connect', { connectionId: '1' }],
    ['connect', { connectionId: '2' }],
    ['authenticated', { connectionId: '1', nodeId: '10:client1' }],
    ['authenticated', { connectionId: '2', nodeId: '10:client2' }]
  ])

  test.app.subscribers = {
    'user/10': {
      '10:client1': { filters: { '{}': true } },
      '10:client2': { filters: { '{}': true } }
    }
  }
  let unsubscribedClientNodeIds: string[] = []
  test.app.on('unsubscribed', (action, meta, clientNodeId) => {
    unsubscribedClientNodeIds.push(clientNodeId)
    expect(test.app.nodeIds.get(clientNodeId)).toBeDefined()
  })
  client1.destroy()
  await setTimeout(1)

  expect(unsubscribedClientNodeIds).toEqual(['10:client1'])
  expect(Array.from(test.app.userIds.keys())).toEqual(['10'])
  expect(test.app.subscribers).toEqual({
    'user/10': { '10:client2': { filters: { '{}': true } } }
  })
  expect(client1.connection.connected).toBe(false)
  expect(pullNewReports()).toMatchObject([
    ['unsubscribed', { channel: 'user/10' }],
    ['disconnect', { nodeId: '10:client1' }]
  ])

  client2.destroy()
  await setTimeout(1)

  expect(unsubscribedClientNodeIds).toEqual(['10:client1', '10:client2'])
  expect(pullNewReports()).toMatchObject([
    ['unsubscribed', { channel: 'user/10' }],
    ['disconnect', { nodeId: '10:client2' }]
  ])
  expect(test.app.connected.size).toEqual(0)
  expect(test.app.clientIds.size).toEqual(0)
  expect(test.app.nodeIds.size).toEqual(0)
  expect(test.app.userIds.size).toEqual(0)
  expect(test.app.subscribers).toEqual({})
  expect(disconnectedKeys).toEqual(['1', '2'])
})

it('reports client ID before authentication', async () => {
  let test = createReporter()
  let client = createClient(test.app)

  await client.connection.connect()
  client.destroy()
  expect(test.reports[1]).toEqual(['disconnect', { connectionId: '1' }])
})

it('does not report users disconnects on server destroy', async () => {
  let test = createReporter()

  let client = createClient(test.app)

  await client.connection.connect()
  test.app.destroy()
  expect(test.app.connected.size).toEqual(0)
  expect(client.connection.connected).toBe(false)
  expect(test.names).toEqual(['connect', 'destroy'])
  expect(test.reports[1]).toEqual(['destroy', undefined])
})

it('destroys on disconnect', async () => {
  let client = createClient(createServer())
  spyOn(client, 'destroy')
  await client.connection.connect()
  let pair = getPair(client)
  pair.right.disconnect()
  await pair.wait()

  expect((client.destroy as any as Spy).callCount).toEqual(1)
})

it('reports on wrong authentication', async () => {
  let test = createReporter()
  test.app.auth(async () => false)
  let client = new ServerClient(test.app, createConnection(), 1)
  await connect(client)

  expect(test.names).toEqual(['connect', 'unauthenticated', 'disconnect'])
  expect(test.reports[1]).toEqual([
    'unauthenticated',
    {
      connectionId: '1',
      nodeId: '10:uuid',
      subprotocol: 1
    }
  ])
})

it('reports about authentication error', async () => {
  let test = createReporter()
  let error = new Error('test')
  let errors: Error[] = []
  test.app.on('error', e => {
    errors.push(e)
  })
  test.app.auth(() => {
    throw error
  })
  let client = new ServerClient(test.app, createConnection(), 1)
  await connect(client)

  expect(test.names).toEqual([
    'connect',
    'error',
    'unauthenticated',
    'disconnect'
  ])
  expect(test.reports[1]).toEqual([
    'error',
    {
      err: error,
      nodeId: '10:uuid'
    }
  ])
  expect(errors).toEqual([error])
})

it('blocks authentication bruteforce', async () => {
  let test = createReporter()
  test.app.auth(async () => false)

  async function connectNext(num: number): Promise<void> {
    let client = new ServerClient(test.app, createConnection(), num)
    await connect(client, `${num}:uuid`)
  }

  await Promise.all([1, 2, 3, 4, 5].map(i => connectNext(i)))
  expect(test.names.filter(i => i === 'disconnect')).toHaveLength(5)
  expect(test.names.filter(i => i === 'unauthenticated')).toHaveLength(5)
  expect(test.names.filter(i => i === 'clientError')).toHaveLength(2)
  test.reports
    .filter(i => i[0] === 'clientError')
    .forEach(report => {
      expect(report[1].err.type).toEqual('bruteforce')
      expect(report[1].nodeId).toMatch(/(4|5):uuid/)
    })
  await setTimeout(3050)

  await connectNext(6)

  expect(test.names.filter(i => i === 'disconnect')).toHaveLength(6)
  expect(test.names.filter(i => i === 'unauthenticated')).toHaveLength(6)
  expect(test.names.filter(i => i === 'clientError')).toHaveLength(2)
})

it('reports on server in user name', async () => {
  let test = createReporter()
  test.app.auth(async () => true)
  let client = new ServerClient(test.app, createConnection(), 1)
  await connect(client, 'server:x')

  expect(test.names).toEqual(['connect', 'unauthenticated', 'disconnect'])
  expect(test.reports[1]).toEqual([
    'unauthenticated',
    {
      connectionId: '1',
      nodeId: 'server:x',
      subprotocol: 1
    }
  ])
})

it('does not set user before authentication', async () => {
  let test = createReporter()
  let finish: (result: boolean) => void = () => {}
  test.app.auth(({ client }) => {
    expect(client.nodeId).toBeUndefined()
    expect(client.clientId).toBeUndefined()
    expect(client.userId).toBeUndefined()
    return new Promise(resolve => {
      finish = resolve
    })
  })
  let client = createClient(test.app)
  await client.connection.connect()
  let auth = privateMethods(client).auth('10:client:a', undefined)
  expect(client.userId).toBeUndefined()

  finish(true)
  expect(await auth).toBe(true)
  expect(client.nodeId).toEqual('10:client:a')
  expect(client.clientId).toEqual('10:client')
  expect(client.userId).toEqual('10')
})

it('allows only one authentication per connection', async () => {
  let test = createReporter()
  let checks: (string | undefined)[] = []
  test.app.auth(async ({ userId }) => {
    checks.push(userId)
    if (userId !== '10') await setTimeout(50)
    return userId === '10'
  })
  let processed: (string | undefined)[] = []
  test.app.type('FOO', {
    access: () => true,
    process(ctx) {
      processed.push(ctx.userId)
    }
  })

  for (let type of ['connect', 'connected']) {
    let client = await connectClient(test.app, '10:uuid')
    let right = getPair(client).right
    right.send([
      type,
      client.node.localProtocol,
      '20:uuid',
      type === 'connect' ? 0 : [0, 0],
      { subprotocol: 1 }
    ] as any)
    await setTimeout(10)
    if (right.connected) {
      right.send(['sync', 1, { type: 'FOO' }, { id: '1 20:uuid', time: 1 }])
    }
    await setTimeout(100)

    expect(client.connection.connected).toBe(false)
  }

  expect(checks).toEqual(['10', '10'])
  expect(processed).toEqual([])
  expect(test.app.connected.size).toEqual(0)
})

it('refuses second authentication during the first one', async () => {
  let app = createServer()
  let checks: string[] = []
  app.auth(async ({ userId }) => {
    checks.push(userId)
    await setTimeout(50)
    return true
  })
  let client = createClient(app)
  await client.connection.connect()
  let protocol = client.node.localProtocol
  let right = getPair(client).right
  right.send(['connect', protocol, '10:uuid', 0, { subprotocol: 1 }])
  right.send(['connect', protocol, '20:uuid', 0, { subprotocol: 1 }])
  await setTimeout(100)

  expect(checks).toEqual(['10'])
  expect(client.connection.connected).toBe(false)
  expect(app.clientIds.size).toEqual(0)
})

it('keeps other client on wrong authentication with its ID', async () => {
  let app = createServer()
  app.auth(async ({ token }) => token === 'good')
  let client1 = createClient(app)
  await connect(client1, '10:client:a', { token: 'good' })

  let client2 = createClient(app)
  await connect(client2, '10:client:a', { token: 'bad' })

  expect(client2.connection.connected).toBe(false)
  expect(app.clientIds.get('10:client')).toBe(client1)
  expect(app.nodeIds.get('10:client:a')).toBe(client1)
  expect(app.userIds.get('10')).toEqual([client1])
})

it('ignores client disconnected during authentication', async () => {
  let test = createReporter()
  let finish: (result: boolean) => void = () => {}
  test.app.auth(() => {
    return new Promise(resolve => {
      finish = resolve
    })
  })
  let client = createClient(test.app)
  await client.connection.connect()
  let auth = privateMethods(client).auth('10:client:a', undefined)
  client.destroy()
  finish(true)

  expect(await auth).toBe(false)
  expect(test.app.clientIds.size).toEqual(0)
  expect(test.app.nodeIds.size).toEqual(0)
  expect(test.app.userIds.size).toEqual(0)
  expect(test.names).toEqual(['connect', 'disconnect'])
})

it('remembers wrong authentication of disconnected client', async () => {
  let test = createReporter()
  let finish: (result: boolean) => void = () => {}
  test.app.auth(() => {
    return new Promise(resolve => {
      finish = resolve
    })
  })
  let client = createClient(test.app)
  await client.connection.connect()
  let auth = privateMethods(client).auth('10:client:a', undefined)
  client.destroy()
  finish(false)

  expect(await auth).toBe(false)
  expect(test.names).toEqual(['connect', 'disconnect', 'unauthenticated'])
})

it('authenticates user', async () => {
  let test = createReporter()
  test.app.auth(async ({ client, headers, token, userId }) => {
    return (
      token === 'token' &&
      userId === 'a' &&
      client === testClient &&
      headers.locale === 'fr'
    )
  })
  let testClient = createClient(test.app)
  testClient.node.remoteHeaders = { locale: 'fr' }

  let authenticated: [ServerClient, number][] = []
  test.app.on('authenticated', (...args) => {
    authenticated.push(args)
  })

  await connect(testClient, 'a:b:uuid', { token: 'token' })

  expect(testClient.userId).toEqual('a')
  expect(testClient.clientId).toEqual('a:b')
  expect(testClient.nodeId).toEqual('a:b:uuid')
  expect(testClient.node.authenticated).toBe(true)
  expect(test.app.nodeIds).toEqual(new Map([['a:b:uuid', testClient]]))
  expect(test.app.clientIds).toEqual(new Map([['a:b', testClient]]))
  expect(test.app.userIds).toEqual(new Map([['a', [testClient]]]))
  expect(test.names).toEqual(['connect', 'authenticated'])
  expect(test.reports[1]).toEqual([
    'authenticated',
    {
      connectionId: '1',
      nodeId: 'a:b:uuid',
      subprotocol: 1
    }
  ])
  expect(authenticated).toHaveLength(1)
  expect(authenticated[0]![0]).toBe(testClient)
  expect(typeof authenticated[0]![1]).toEqual('number')
})

it('supports non-promise authenticator', async () => {
  let app = createServer()
  app.auth(({ token }) => token === 'token')
  let client = createClient(app)
  await connect(client, '10:uuid', { token: 'token' })
  expect(client.node.authenticated).toBe(true)
})

it('supports cookie based authenticator', async () => {
  let app = createServer()
  app.auth(({ cookie }) => cookie.token === 'good')
  let client = createClient(app)
  privateMethods(client.connection.ws).upgradeReq = {
    headers: {
      cookie: 'token=good; a=b'
    }
  }
  await connect(client, '10:uuid')
  expect(client.node.authenticated).toBe(true)
})

it('authenticates user without user name', async () => {
  let app = createServer()
  let client = createClient(app)

  await connect(client, 'uuid', { token: 'token' })

  expect(client.userId).toBeUndefined()
  expect(app.userIds.size).toEqual(0)
})

it('reports about synchronization errors', async () => {
  let test = createReporter()
  let client = createClient(test.app)
  await client.connection.connect()
  sendTo(client, ['error', 'wrong-format'])
  await getPair(client).wait()

  expect(test.names).toEqual(['connect', 'error'])
  let err = new LoguxError('wrong-format', undefined, true)
  // @ts-expect-error Unofficial object extend for internal needs
  err.connectionId = '1'
  expect(test.reports[1]).toEqual(['error', { connectionId: '1', err }])
})

it('checks subprotocol', async () => {
  let test = createReporter()
  let client = createClient(test.app)
  await connect(client, '10:uuid', { subprotocol: 0 })

  expect(test.names).toEqual(['connect', 'clientError', 'disconnect'])
  let err = new LoguxError('wrong-subprotocol', {
    supported: 1,
    used: 0
  })
  // @ts-expect-error Unofficial object extend for internal needs
  err.connectionId = '1'
  expect(test.reports[1]).toEqual(['clientError', { connectionId: '1', err }])
})

it('sends server environment in development', async () => {
  let app = createServer({ env: 'development' })
  let client = await connectClient(app)
  let headers = sent(client).find(i => i[0] === 'headers')
  expect(headers).toEqual(['headers', { env: 'development' }])
})

it('does not send server environment in production', async () => {
  let app = createServer({ env: 'production' })
  app.auth(async () => true)

  let client = await connectClient(app)
  expect(sent(client)[0]![4]).toEqual({ subprotocol: 1 })
})

it('disconnects zombie', async () => {
  let test = createReporter()

  let client1 = createClient(test.app)
  let client2 = createClient(test.app)

  await client1.connection.connect()
  client1.node.remoteSubprotocol = 1
  privateMethods(client1).auth('10:client:a', {})

  await client2.connection.connect()
  client2.node.remoteSubprotocol = 1
  privateMethods(client2).auth('10:client:b', {})
  await setTimeout(0)

  expect(Array.from(test.app.connected.keys())).toEqual([client2.key])
  expect(test.names).toEqual([
    'connect',
    'connect',
    'authenticated',
    'zombie',
    'authenticated'
  ])
  expect(test.reports[3]).toEqual(['zombie', { nodeId: '10:client:a' }])
})

it('checks action access', async () => {
  let test = createReporter()
  let finalled = 0
  test.app.type('FOO', {
    access: () => false,
    finally() {
      finalled += 1
    }
  })

  let client = await connectClient(test.app)
  await sendTo(client, [
    'sync',
    2,
    { type: 'FOO' },
    { id: '1 10:uuid', time: 1 }
  ])

  expect(test.names).toEqual(['connect', 'authenticated', 'denied', 'add'])
  expect(test.app.log.actions()).toEqual([
    {
      action: { type: 'FOO' },
      id: '1 10:uuid',
      reason: 'denied',
      type: 'logux/undo'
    }
  ])
  expect(finalled).toEqual(1)
})

it('checks action creator', async () => {
  let test = createReporter()
  test.app.type('GOOD', { access: () => true })
  test.app.type('BAD', { access: () => true })

  let client = await connectClient(test.app)
  await sendTo(client, [
    'sync',
    2,
    { type: 'GOOD' },
    { id: '1 10:uuid', time: 1 },
    { type: 'BAD' },
    { id: '2 1:uuid', time: 2 }
  ])

  expect(test.names).toEqual([
    'connect',
    'authenticated',
    'denied',
    'add',
    'add',
    'add'
  ])
  expect(test.reports[2]).toEqual(['denied', { actionId: '2 1:uuid' }])
  expect(test.reports[4]![1].meta.id).toEqual('1 10:uuid')
  expect(test.app.log.actions()).toEqual([
    { type: 'GOOD' },
    {
      action: { type: 'BAD' },
      id: '2 1:uuid',
      reason: 'denied',
      type: 'logux/undo'
    },
    { id: '1 10:uuid', type: 'logux/processed' }
  ])
})

it('allows subscribe and unsubscribe actions', async () => {
  let test = createReporter()
  test.app.channel('a', { access: () => true })

  let client = await connectClient(test.app)
  await sendTo(client, [
    'sync',
    3,
    { channel: 'a', type: 'logux/subscribe' },
    { id: '1 10:uuid', time: 1 },
    { channel: 'b', type: 'logux/unsubscribe' },
    { id: '2 10:uuid', time: 2 },
    { type: 'logux/undo' },
    { id: '3 10:uuid', time: 3 }
  ])

  expect(test.names[8]).toEqual('unknownType')
  expect(test.reports[8]![1].actionId).toEqual('3 10:uuid')
  expect(test.names).toContain('unsubscribed')
  expect(test.names).toContain('subscribed')
})

it('checks action meta', async () => {
  let test = createReporter()
  test.app.type('GOOD', { access: () => true }, { queue: '1' })
  test.app.type('BAD', { access: () => true }, { queue: '2' })

  test.app.log.generateId()
  test.app.log.generateId()

  let client = await connectClient(test.app)
  await sendTo(client, [
    'sync',
    2,
    { type: 'BAD' },
    { id: '1 10:uuid', status: 'processed', time: 1 },
    { type: 'GOOD' },
    {
      id: '2 10:uuid',
      subprotocol: 1,
      time: 3
    }
  ])

  expect(test.app.log.actions()).toEqual([
    {
      action: { type: 'BAD' },
      id: '1 10:uuid',
      reason: 'denied',
      type: 'logux/undo'
    },
    { id: '2 10:uuid', type: 'logux/processed' },
    { type: 'GOOD' }
  ])
  expect(test.names).toEqual([
    'connect',
    'authenticated',
    'denied',
    'add',
    'add',
    'add'
  ])
  expect(test.reports[2]![1].actionId).toEqual('1 10:uuid')
  expect(test.reports[4]![1].meta.id).toEqual('2 10:uuid')
})

it('ignores unknown action types', async () => {
  let test = createReporter()

  let client = await connectClient(test.app)
  await sendTo(client, [
    'sync',
    2,
    { type: 'UNKNOWN' },
    { id: '1 10:uuid', time: 1 }
  ])

  expect(test.app.log.actions()).toEqual([
    {
      action: { type: 'UNKNOWN' },
      id: '1 10:uuid',
      reason: 'unknownType',
      type: 'logux/undo'
    }
  ])
  expect(test.names).toEqual(['connect', 'authenticated', 'unknownType', 'add'])
  expect(test.reports[2]).toEqual([
    'unknownType',
    {
      actionId: '1 10:uuid',
      type: 'UNKNOWN'
    }
  ])
})

it('checks user access for action', async () => {
  let test = createReporter({ env: 'development' })
  type FooAction = {
    bar: boolean
    type: 'FOO'
  }
  test.app.type<FooAction>('FOO', {
    async access(ctx, action, meta) {
      expect(ctx.userId).toEqual('10')
      expect(ctx.subprotocol).toEqual(1)
      expect(meta.id).toBeDefined()
      return action.bar
    }
  })

  let client = await connectClient(test.app)
  await sendTo(client, [
    'sync',
    2,
    { bar: true, type: 'FOO' },
    { id: '1 10:uuid', time: 1 },
    { type: 'FOO' },
    { id: '2 10:uuid', time: 2 }
  ])
  await setTimeout(50)
  expect(test.app.log.actions()).toEqual([
    { bar: true, type: 'FOO' },
    { id: '1 10:uuid', type: 'logux/processed' },
    {
      action: { type: 'FOO' },
      id: '2 10:uuid',
      reason: 'denied',
      type: 'logux/undo'
    }
  ])
  expect(test.names).toEqual([
    'connect',
    'authenticated',
    'add',
    'add',
    'denied',
    'add'
  ])
  expect(test.reports.find(i => i[0] === 'denied')![1].actionId).toEqual(
    '2 10:uuid'
  )
  expect(sent(client).find(i => i[0] === 'debug')).toEqual([
    'debug',
    'error',
    'Action "2 10:uuid" was denied'
  ])
})

it('takes subprotocol from action meta', async () => {
  let app = createServer()
  let subprotocols: number[] = []
  app.type('FOO', {
    access: () => true,
    process(ctx) {
      subprotocols.push(ctx.subprotocol)
    }
  })

  let client = await connectClient(app)
  app.process({ type: 'FOO' }, { id: `1 ${client.nodeId}`, subprotocol: 1 })
  await setTimeout(1)

  expect(subprotocols).toEqual([1])
})

it('reports about errors in access callback', async () => {
  let err = new Error('test')

  let test = createReporter()
  let finalled = 0
  test.app.type('FOO', {
    access() {
      throw err
    },
    finally() {
      finalled += 1
    }
  })

  let throwed
  test.app.on('error', e => {
    throwed = e
  })

  let client = await connectClient(test.app)
  await sendTo(client, [
    'sync',
    2,
    { bar: true, type: 'FOO' },
    { id: '1 10:uuid', time: 1 }
  ])

  expect(test.app.log.actions()).toEqual([
    {
      action: { bar: true, type: 'FOO' },
      id: '1 10:uuid',
      reason: 'error',
      type: 'logux/undo'
    }
  ])
  expect(test.names).toEqual(['connect', 'authenticated', 'error', 'add'])
  expect(test.reports[2]).toEqual([
    'error',
    {
      actionId: '1 10:uuid',
      err
    }
  ])
  expect(throwed).toEqual(err)
  expect(finalled).toEqual(1)
})

it('adds resend keys', async () => {
  let test = createReporter()
  test.app.type('FOO', {
    access: () => true,
    resend(ctx, action, meta) {
      expect(ctx.nodeId).toEqual('10:uuid')
      expect(action.type).toEqual('FOO')
      expect(meta.id).toEqual('1 10:uuid')
      return {
        channels: ['a'],
        clients: ['1:client'],
        nodes: ['1:client:other'],
        users: ['1']
      }
    }
  })
  test.app.type('EMPTY', {
    access: () => true
  })

  test.app.log.generateId()
  test.app.log.generateId()

  let client = await connectClient(test.app)
  await sendTo(client, [
    'sync',
    2,
    { type: 'FOO' },
    { id: '1 10:uuid', time: 1 },
    { type: 'EMPTY' },
    { id: '2 10:uuid', time: 2 }
  ])

  expect(test.app.log.actions()).toEqual([
    { type: 'FOO' },
    { id: '1 10:uuid', type: 'logux/processed' },
    { type: 'EMPTY' },
    { id: '2 10:uuid', type: 'logux/processed' }
  ])
  expect(test.names).toEqual([
    'connect',
    'authenticated',
    'add',
    'add',
    'add',
    'add'
  ])
  expect(test.reports[2]![1].action.type).toEqual('FOO')
  expect(test.reports[2]![1].meta.nodes).toEqual(['1:client:other'])
  expect(test.reports[2]![1].meta.clients).toEqual(['1:client'])
  expect(test.reports[2]![1].meta.channels).toEqual(['a'])
  expect(test.reports[2]![1].meta.users).toEqual(['1'])
  expect(test.reports[4]![1].action.type).toEqual('EMPTY')
  expect(test.reports[4]![1].meta.users).not.toBeDefined()
})

it('has channel resend shortcut', async () => {
  let app = createServer()
  app.type('FOO', {
    access: () => true,
    resend() {
      return 'bar'
    }
  })
  app.type('FOOS', {
    access: () => true,
    resend() {
      return ['bar1', 'bar2']
    }
  })

  let client = await connectClient(app)
  await sendTo(client, [
    'sync',
    2,
    { type: 'FOO' },
    { id: '1 10:uuid', time: 1 },
    { type: 'FOOS' },
    { id: '2 10:uuid', time: 2 }
  ])

  expect(app.log.actions()).toEqual([
    { type: 'FOO' },
    { id: '1 10:uuid', type: 'logux/processed' },
    { type: 'FOOS' },
    { id: '2 10:uuid', type: 'logux/processed' }
  ])
  expect(app.log.entries()[0]![1].channels).toEqual(['bar'])
  expect(app.log.entries()[2]![1].channels).toEqual(['bar1', 'bar2'])
})

it('sends old actions by node ID', async () => {
  let app = createServer()
  app.type('A', { access: () => true })

  await app.log.add({ type: 'A' }, { id: '1 server:x' })
  await app.log.add({ type: 'A' }, { id: '2 server:x', nodes: ['10:uuid'] })
  let client = await connectClient(app)

  sendTo(client, ['synced', 2])
  await ready(client)
  expect(sentNames(client)).toEqual(['connected', 'sync', 'ready'])
  expect(sent(client)[1]).toEqual([
    'sync',
    2,
    ...prepare(1, '4', 1),
    { type: 'A' },
    { id: '2 server:x', time: -2 }
  ])
})

it('sends new actions by node ID', async () => {
  let app = createServer()
  app.type('A', { access: () => true })

  let client = await connectClient(app)
  await app.log.add({ type: 'A' }, { id: '1 server:x' })
  await app.log.add({ type: 'A' }, { id: '2 server:x', nodes: ['10:uuid'] })
  sendTo(client, ['synced', 2])
  await setTimeout(10)

  expect(sentNames(client)).toEqual(['connected', 'sync'])
  expect(sent(client)[1]).toEqual([
    'sync',
    2,
    { type: 'A' },
    { id: '2 server:x', time: 2 }
  ])
})

it('sends old actions by client ID', async () => {
  let app = createServer()
  app.type('A', { access: () => true })

  await app.log.add({ type: 'A' }, { id: '1 server:x' })
  await app.log.add({ type: 'A' }, { clients: ['10:client'], id: '2 server:x' })
  let client = await connectClient(app, '10:client:uuid')

  sendTo(client, ['synced', 2])
  await ready(client)
  expect(sentNames(client)).toEqual(['connected', 'sync', 'ready'])
  expect(sent(client)[1]).toEqual([
    'sync',
    2,
    ...prepare(1, '4', 1),
    { type: 'A' },
    { id: '2 server:x', time: -2 }
  ])
})

it('sends new actions by client ID', async () => {
  let app = createServer()
  app.type('A', { access: () => true })

  let client = await connectClient(app, '10:client:uuid')
  await app.log.add({ type: 'A' }, { id: '1 server:x' })
  await app.log.add({ type: 'A' }, { clients: ['10:client'], id: '2 server:x' })
  sendTo(client, ['synced', 2])
  await setTimeout(10)

  expect(sentNames(client)).toEqual(['connected', 'sync'])
  expect(sent(client)[1]).toEqual([
    'sync',
    2,
    { type: 'A' },
    { id: '2 server:x', time: 2 }
  ])
})

it('does not send old action on client excluding', async () => {
  let app = createServer()
  app.type('A', { access: () => true })

  await app.log.add({ type: 'A' }, { id: '1 server:x' })
  await app.log.add(
    { type: 'A' },
    { excludeClients: ['10:client'], id: '2 server:x', users: ['10'] }
  )
  let client = await connectClient(app, '10:client:uuid')

  sendTo(client, ['synced', 2])
  await ready(client)
  expect(sentNames(client)).toEqual(['connected', 'ready'])
})

it('sends old actions by user', async () => {
  let app = createServer()
  app.type('A', { access: () => true })

  await app.log.add({ type: 'A' }, { id: '1 server:x' })
  await app.log.add({ type: 'A' }, { id: '2 server:x', users: ['10'] })
  let client = await connectClient(app)

  sendTo(client, ['synced', 2])
  await ready(client)
  expect(sentNames(client)).toEqual(['connected', 'sync', 'ready'])
  expect(sent(client)[1]).toEqual([
    'sync',
    2,
    ...prepare(1, '4', 1),
    { type: 'A' },
    { id: '2 server:x', time: -2 }
  ])
})

it('sends new actions by user', async () => {
  let app = createServer()
  app.type('A', { access: () => true })

  let client = await connectClient(app)
  await app.log.add({ type: 'A' }, { id: '1 server:x' })
  await app.log.add({ type: 'A' }, { id: '2 server:x', users: ['10'] })
  sendTo(client, ['synced', 2])
  await setTimeout(10)

  expect(sentNames(client)).toEqual(['connected', 'sync'])
  expect(sent(client)[1]).toEqual([
    'sync',
    2,
    { type: 'A' },
    { id: '2 server:x', time: 2 }
  ])
})

it('sends actions from a single `Log#add()` in one message', async () => {
  let app = createServer()
  app.type('A', { access: () => true })

  let client = await connectClient(app, '10:client:uuid')
  await app.log.add([
    [{ type: 'A' }, { clients: ['10:client'], id: '1 server:x' }],
    [{ type: 'A' }, { clients: ['10:client'], id: '2 server:x' }],
    [{ type: 'A' }, { clients: ['10:client'], id: '3 server:x' }]
  ])
  sendTo(client, ['synced', 3])
  await setTimeout(10)

  expect(sentNames(client)).toEqual(['connected', 'sync'])
  expect(sent(client)[1]).toEqual([
    'sync',
    3,
    { type: 'A' },
    { id: '1 server:x', time: 1 },
    { type: 'A' },
    { id: '2 server:x', time: 2 },
    { type: 'A' },
    { id: '3 server:x', time: 3 }
  ])
})

it('sends a batch to every client separately', async () => {
  let app = createServer()
  app.type('A', { access: () => true })

  let client1 = await connectClient(app, '10:client:uuid')
  let client2 = await connectClient(app, '20:client:uuid')
  await app.log.add([
    [{ type: 'A' }, { clients: ['10:client'], id: '1 server:x' }],
    [{ type: 'A' }, { clients: ['20:client'], id: '2 server:x' }],
    [{ type: 'A' }, { clients: ['10:client'], id: '3 server:x' }]
  ])
  await setTimeout(10)

  expect(sentNames(client1)).toEqual(['connected', 'sync'])
  expect(actions(client1)).toEqual([{ type: 'A' }, { type: 'A' }])
  expect(sentNames(client2)).toEqual(['connected', 'sync'])
  expect(actions(client2)).toEqual([{ type: 'A' }])
})

it('waits for client confirmation', async () => {
  let app = createServer()
  app.type('A', { access: () => true })

  let client = await connectClient(app, '10:client:uuid')
  await ready(client)
  expect(await app.drain('10:client')).toBe(true)
  expect(await app.drain('10:unknown')).toBe(false)

  await app.log.add([
    [{ type: 'A' }, { clients: ['10:client'], id: '1 server:x' }]
  ])
  let drained: boolean | undefined
  let draining = app.drain('10:client').then(result => {
    drained = result
  })
  await setTimeout(10)
  expect(drained).toBeUndefined()

  sendTo(client, ['synced', 1])
  await draining
  expect(drained).toBe(true)
})

it('stops waiting for confirmation on disconnect', async () => {
  let app = createServer()
  app.type('A', { access: () => true })

  let client = await connectClient(app, '10:client:uuid')
  await app.log.add([
    [{ type: 'A' }, { clients: ['10:client'], id: '1 server:x' }]
  ])
  let draining = app.drain('10:client')
  await setTimeout(10)

  client.destroy()
  expect(await draining).toBe(false)
  expect(await app.drain('10:client')).toBe(false)
})

it('sends `ready` only after the client `ready`', async () => {
  let app = createServer()
  app.type('A', { access: () => true })

  await app.log.add({ type: 'A' }, { id: '1 server:x', users: ['10'] })
  let client = await connectClient(app)
  sendTo(client, ['synced', 1])
  await setTimeout(10)
  expect(sentNames(client)).toEqual(['connected', 'sync'])

  await ready(client)
  expect(sentNames(client)).toEqual(['connected', 'sync', 'ready'])
  expect(sent(client)[2]).toEqual(['ready', 1])
})

it('sends `ready` after channels were loaded', async () => {
  let app = createServer()
  let load: (() => void) | undefined
  app.channel('foo', {
    access: () => true,
    async load(ctx) {
      await new Promise<void>(resolve => {
        load = resolve
      })
      await ctx.sendBack({ type: 'FOO' })
    }
  })

  let client = await connectClient(app, '10:1:uuid')
  // `synced` is sent after the terminal answer of the subscription
  sendTo(client, [
    'sync',
    1,
    { channel: 'foo', type: 'logux/subscribe' },
    { id: '1 10:1:uuid', time: 1 }
  ])
  sendTo(client, ['ready', 1])
  await expect.poll(() => load).toBeDefined()
  expect(sentNames(client)).toEqual(['connected'])

  load!()
  await expect
    .poll(() => sentNames(client))
    .toEqual(['connected', 'sync', 'sync', 'synced'])

  sendTo(client, ['synced', 1])
  sendTo(client, ['synced', 2])
  await expect.poll(() => sentNames(client)).toEqual([
    'connected',
    'sync',
    'sync',
    'synced',
    'ready'
  ])
})

it('sends `ready` after the pending actions', async () => {
  let app = createServer()
  let finish: (() => void) | undefined
  app.type('SLOW', {
    access: () => true,
    process() {
      return new Promise<void>(resolve => {
        finish = resolve
      })
    }
  })

  let client = await connectClient(app, '10:1:uuid')
  void sendTo(client, [
    'sync',
    1,
    { type: 'SLOW' },
    { id: '1 10:1:uuid', time: 1 }
  ])
  await setTimeout(10)
  sendTo(client, ['ready', 0])
  await setTimeout(10)
  expect(sentNames(client)).toEqual(['connected'])

  if (typeof finish === 'undefined') throw new Error('process is not set')
  finish()
  await setTimeout(10)
  sendTo(client, ['synced', 1])
  await setTimeout(10)
  expect(sentNames(client)).toEqual(['connected', 'sync', 'synced', 'ready'])
})

it('forgets a task of a disconnected client only after its end', async () => {
  let app = createServer()
  let finish: (() => void) | undefined
  app.type('SLOW', {
    access: () => true,
    process() {
      return new Promise<void>(resolve => {
        finish = resolve
      })
    }
  })

  let client = await connectClient(app, '10:1:uuid')
  void sendTo(client, [
    'sync',
    1,
    { type: 'SLOW' },
    { id: '1 10:1:uuid', time: 1 }
  ])
  await setTimeout(10)
  let { clientTasks } = privateMethods(app).runner
  // `waitForClient()` loops until this set is empty. We check the set,
  // because an endless loop would block the test runner too.
  let tasks = clientTasks.get(client)
  expect(tasks.size).toEqual(1)

  client.destroy()
  if (typeof finish === 'undefined') throw new Error('process is not set')
  finish()
  await setTimeout(10)
  expect(tasks.size).toEqual(0)
  expect(clientTasks.size).toEqual(0)
})

it('waits for the client tasks in the ready barrier', async () => {
  let app = createServer()
  let finish: (() => void) | undefined
  app.type('SLOW', {
    access: () => true,
    process() {
      return new Promise<void>(resolve => {
        finish = resolve
      })
    }
  })

  let client = await connectClient(app, '10:1:uuid')
  void sendTo(client, [
    'sync',
    1,
    { type: 'SLOW' },
    { id: '1 10:1:uuid', time: 1 }
  ])
  await setTimeout(10)

  // The client could send `ready` before this action
  client.node.remoteReady = true
  let barrier = false
  void privateMethods(client)
    .waitForReady()
    .then(() => {
      barrier = true
    })
  await setTimeout(10)
  expect(barrier).toBe(false)

  if (typeof finish === 'undefined') throw new Error('process is not set')
  finish()
  await setTimeout(10)
  sendTo(client, ['synced', 1])
  await setTimeout(10)
  expect(barrier).toBe(true)
})

it('sends new actions by channel', async () => {
  let app = createServer()
  app.type('FOO', { access: () => true })
  app.type('BAR', { access: () => true })

  let client = await connectClient(app)
  app.subscribers.foo = {
    '10:uuid': { filters: { '{}': true } }
  }
  app.subscribers.bar = {
    '10:uuid': {
      filters: {
        '{}': (ctx, action, meta) => {
          expect(meta.id).toContain(' server:x')
          expect(ctx.isServer).toBe(true)
          return privateMethods(action).secret !== true
        }
      }
    }
  }
  await app.log.add({ type: 'FOO' }, { id: '1 server:x' })
  await app.log.add({ type: 'FOO' }, { channels: ['foo'], id: '2 server:x' })
  await app.log.add(
    { secret: true, type: 'BAR' },
    {
      channels: ['bar'],
      id: '3 server:x'
    }
  )
  await app.log.add({ type: 'BAR' }, { channels: ['bar'], id: '4 server:x' })
  sendTo(client, ['synced', 2])
  sendTo(client, ['synced', 4])
  await ready(client)

  expect(sentNames(client)).toEqual(['connected', 'sync', 'sync', 'ready'])
  expect(sent(client)[1]).toEqual([
    'sync',
    2,
    { type: 'FOO' },
    { id: '2 server:x', time: 2 }
  ])
  expect(sent(client)[2]).toEqual([
    'sync',
    4,
    { type: 'BAR' },
    { id: '4 server:x', time: 4 }
  ])
})

it('excludes client from channel', async () => {
  let app = createServer()
  app.type('FOO', { access: () => true })

  let client1 = await connectClient(app, '10:1:uuid')
  let client2 = await connectClient(app, '10:2:uuid')
  app.subscribers.foo = {
    '10:1:uuid': { filters: { '{}': true } },
    '10:2:uuid': { filters: { '{}': true } }
  }
  await app.log.add(
    { type: 'FOO' },
    { channels: ['foo'], excludeClients: ['10:1'], id: '2 server:x' }
  )
  await setTimeout(10)

  expect(sentNames(client1)).toEqual(['connected'])
  expect(sentNames(client2)).toEqual(['connected', 'sync'])
  expect(sent(client2)[1]).toEqual([
    'sync',
    1,
    { type: 'FOO' },
    { id: '2 server:x', time: 1 }
  ])
})

it('works with channel according client ID', async () => {
  let app = createServer()
  app.type('FOO', { access: () => true })
  app.type('BAR', { access: () => true })

  let client = await connectClient(app, '10:uuid:a')
  app.subscribers.foo = {
    '10:uuid:b': { filters: { '{}': true } },
    '10:uuid:c': { filters: { '{}': true } }
  }
  await app.log.add({ type: 'FOO' }, { channels: ['foo'], id: '2 server:x' })
  sendTo(client, ['synced', 1])
  await setTimeout(10)

  expect(sentNames(client)).toEqual(['connected', 'sync'])
  expect(sent(client)[1]).toEqual([
    'sync',
    1,
    { type: 'FOO' },
    { id: '2 server:x', time: 1 }
  ])
})

it('sends old action only once', async () => {
  let app = createServer()
  app.type('FOO', { access: () => true })

  await app.log.add(
    { type: 'FOO' },
    {
      clients: ['10:uuid', '10:uuid'],
      id: '1 server:x',
      nodes: ['10:uuid', '10:uuid'],
      users: ['10', '10']
    }
  )
  let client = await connectClient(app)

  sendTo(client, ['synced', 2])
  await ready(client)
  expect(sentNames(client)).toEqual(['connected', 'sync', 'ready'])
  expect(sent(client)[1]).toEqual([
    'sync',
    1,
    ...prepare(1, '3', 1),
    { type: 'FOO' },
    { id: '1 server:x', time: -2 }
  ])
})

function prepares(client: ServerClient): Action[] {
  return sent(client)
    .filter(i => i[0] === 'sync')
    .flatMap(i => i.filter((j, index) => index > 1 && index % 2 === 0))
    .filter((i: any) => i.type === 'logux/prepare') as Action[]
}

it('sends `logux/prepare` before all other actions', async () => {
  let app = createServer()
  app.type('A', { access: () => true })

  await app.log.add({ type: 'A' }, { id: '1 server:x', users: ['10'] })
  await app.log.add({ type: 'A' }, { id: '2 server:x' })
  await app.log.add({ type: 'A' }, { id: '3 server:x', users: ['10'] })
  let client = await connectClient(app)
  await setTimeout(10)

  let first = sent(client)[1]!
  // Only the actions for this client are counted
  expect(first.filter((i, index) => index > 1 && index % 2 === 0)).toEqual([
    { actions: 2, type: 'logux/prepare' },
    { type: 'A' },
    { type: 'A' }
  ])
})

it('counts actions from all the messages in `logux/prepare`', async () => {
  let app = createServer({ syncBatch: 2 })
  app.type('A', { access: () => true })

  for (let i = 1; i <= 5; i++) {
    await app.log.add({ type: 'A' }, { id: `${i} server:x`, users: ['10'] })
  }
  let client = await connectClient(app)
  await setTimeout(10)

  let syncs = sent(client).filter(i => i[0] === 'sync')
  expect(syncs.map(i => (i.length - 2) / 2)).toEqual([2, 2, 2])
  expect(prepares(client)).toEqual([{ actions: 5, type: 'logux/prepare' }])
})

it('does not send `logux/prepare` without actions in the log', async () => {
  let app = createServer()
  app.type('A', { access: () => true })

  let client = await connectClient(app)
  await setTimeout(10)
  expect(sentNames(client)).toEqual(['connected'])

  await app.log.add({ type: 'A' }, { id: '1 server:x', users: ['10'] })
  await setTimeout(10)
  expect(prepares(client)).toEqual([])
  expect(actions(client)).toEqual([{ type: 'A' }])
})

it('does not count channel actions in `logux/prepare`', async () => {
  let app = createServer()
  app.type('A', { access: () => true })
  app.channel('foo', {
    access: () => true,
    load() {
      return [{ type: 'FOO' }, { type: 'FOO' }]
    }
  })

  await app.log.add({ type: 'A' }, { id: '1 server:x', users: ['10'] })
  let client = await connectClient(app, '10:1:uuid')
  await sendTo(client, [
    'sync',
    1,
    { channel: 'foo', type: 'logux/subscribe' },
    { id: '1 10:1:uuid', time: 1 }
  ])
  await setTimeout(10)

  expect(actions(client)).toEqual([
    { type: 'A' },
    { type: 'FOO' },
    { type: 'FOO' }
  ])
  expect(prepares(client)).toEqual([{ actions: 1, type: 'logux/prepare' }])
})

it('sends debug back on unknown type', async () => {
  let app = createServer({ env: 'development' })
  let client1 = await connectClient(app)
  let client2 = await connectClient(app, '20:uuid')
  void app.process({ type: 'UNKNOWN' }, { id: '1 server:x' })
  void app.process({ type: 'UNKNOWN' }, { id: '2 10:uuid' }).catch(() => {})
  await getPair(client1).wait('right')

  expect(sent(client1).find(i => i[0] === 'debug')).toEqual([
    'debug',
    'error',
    'Action with unknown type UNKNOWN'
  ])
  expect(sentNames(client2)).toEqual(['headers', 'connected'])
})

it('does not send debug back on unknown type in production', async () => {
  let app = createServer({ env: 'production' })
  let client = await connectClient(app)
  await app.process({ type: 'U' }, { id: '1 10:uuid' }).catch(() => {})
  await getPair(client).wait('right')

  expect(sentNames(client)).toEqual(['connected', 'sync'])
})

it('decompress subprotocol', async () => {
  let app = createServer({ env: 'production' })
  app.type('A', { access: () => true })

  app.log.generateId()
  app.log.generateId()

  let client = await connectClient(app)
  await sendTo(client, [
    'sync',
    2,
    { type: 'A' },
    { id: '1 10:uuid', time: 1 },
    { type: 'A' },
    { id: '2 10:uuid', subprotocol: 2, time: 2 }
  ])

  let entries = app.log.entries()
  expect(entries.find(i => i[1].id === '1 10:uuid')![1].subprotocol).toEqual(1)
  expect(entries.find(i => i[1].id === '2 10:uuid')![1].subprotocol).toEqual(2)
})

it('has custom processor for unknown type', async () => {
  let test = createReporter()
  let calls: string[] = []
  test.app.otherType({
    access() {
      calls.push('access')
      return true
    },
    process() {
      calls.push('process')
    }
  })
  let client = await connectClient(test.app)
  await sendTo(client, [
    'sync',
    1,
    { type: 'UNKOWN' },
    { id: '1 10:uuid', time: 1 }
  ])

  expect(test.names).toEqual(['connect', 'authenticated', 'add', 'add'])
  expect(calls).toEqual(['access', 'process'])
})

it('allows to reports about unknown type in custom processor', async () => {
  let test = createReporter()
  let calls: string[] = []
  test.app.otherType({
    access(ctx, action, meta) {
      calls.push('access')
      test.app.unknownType(action, meta)
      return true
    },
    process() {
      calls.push('process')
    }
  })
  let client = await connectClient(test.app)
  await sendTo(client, [
    'sync',
    1,
    { type: 'UNKOWN' },
    { id: '1 10:uuid', time: 1 }
  ])

  expect(test.names).toEqual(['connect', 'authenticated', 'unknownType', 'add'])
  expect(calls).toEqual(['access'])
})

it('allows to use different node ID', async () => {
  let app = createServer()
  let calls = 0
  app.type('A', {
    access(ctx, action, meta) {
      expect(ctx.nodeId).toEqual('10:client:other')
      expect(meta.id).toEqual('1 10:client:other')
      calls += 1
      return true
    }
  })
  let client = await connectClient(app, '10:client:uuid')
  await sendTo(client, [
    'sync',
    1,
    { type: 'A' },
    { id: '1 10:client:other', time: 1 }
  ])

  expect(calls).toEqual(1)
  expect(app.log.entries()[1]![0].type).toEqual('logux/processed')
  expect(app.log.entries()[1]![1].clients).toEqual(['10:client'])
})

it('allows to use different node ID only with same client ID', async () => {
  let test = createReporter()
  let client = await connectClient(test.app, '10:client:uuid')
  await sendTo(client, [
    'sync',
    1,
    { type: 'A' },
    { id: '1 10:clnt:uuid', time: 1 }
  ])

  expect(test.names).toEqual(['connect', 'authenticated', 'denied', 'add'])
})

it('has finally callback', async () => {
  let app = createServer()
  let calls: string[] = []
  let errors: string[] = []
  app.on('error', e => {
    errors.push(e.message)
  })
  app.type(
    'A',
    {
      access: () => true,
      finally() {
        calls.push('A')
      }
    },
    { queue: 'A' }
  )
  app.type(
    'B',
    {
      access: () => true,
      finally() {
        calls.push('B')
      },
      process: () => {}
    },
    { queue: 'B' }
  )
  app.type(
    'C',
    {
      access: () => true,
      finally() {
        calls.push('C')
      },
      resend() {
        throw new Error('C')
      }
    },
    { queue: 'C' }
  )
  app.type(
    'D',
    {
      access() {
        throw new Error('D')
      },
      finally() {
        calls.push('D')
      }
    },
    { queue: 'D' }
  )
  app.type(
    'E',
    {
      access: () => true,
      finally() {
        calls.push('E')
        throw new Error('EE')
      },
      process() {
        throw new Error('E')
      }
    },
    { queue: 'E' }
  )
  let client = await connectClient(app, '10:client:uuid')
  await sendTo(client, [
    'sync',
    5,
    { type: 'A' },
    { id: '1 10:client:other', time: 1 },
    { type: 'B' },
    { id: '2 10:client:other', time: 1 },
    { type: 'C' },
    { id: '3 10:client:other', time: 1 },
    { type: 'D' },
    { id: '4 10:client:other', time: 1 },
    { type: 'E' },
    { id: '5 10:client:other', time: 1 }
  ])

  expect(calls.toSorted()).toEqual(['A', 'B', 'C', 'D', 'E'])
  expect(errors.toSorted()).toEqual(['C', 'D', 'E', 'EE'])
})

it('sends error to author', async () => {
  let app = createServer()
  app.type('A', { access: () => true })
  let client1 = await connectClient(app, '10:1:uuid')
  let client2 = await connectClient(app, '10:2:uuid')

  await sendTo(client2, [
    'sync',
    1,
    { type: 'A' },
    { id: '1 10:1:uuid', time: 1 }
  ])
  await setTimeout(1)

  expect(sent(client1)).toHaveLength(1)
  expect(sent(client2)).toHaveLength(3)
})

it('does not resend actions back', async () => {
  let app = createServer()

  app.type('A', {
    access: () => true,
    resend: () => ({ users: ['10'] })
  })
  app.type('B', {
    access: () => true,
    resend: () => ({ channels: ['all'] })
  })
  app.channel('all', { access: () => true })

  let client1 = await connectClient(app, '10:1:uuid')
  let client2 = await connectClient(app, '10:2:uuid')

  await sendTo(client1, [
    'sync',
    1,
    { channel: 'all', type: 'logux/subscribe' },
    { id: '1 10:1:uuid', time: 1 }
  ])
  await sendTo(client2, [
    'sync',
    1,
    { channel: 'all', type: 'logux/subscribe' },
    { id: '1 10:2:uuid', time: 1 }
  ])

  await sendTo(client1, [
    'sync',
    4,
    { type: 'A' },
    { id: '2 10:1:uuid', time: 2 },
    { type: 'B' },
    { id: '3 10:1:uuid', time: 3 }
  ])
  await setTimeout(10)

  expect(actions(client1)).toEqual([])
  expect(actions(client2)).toEqual([{ type: 'A' }, { type: 'B' }])
})

it('moves position of clients without the action', async () => {
  let app = createServer()
  app.type('A', { access: () => true })

  let receiver = await connectClient(app, '10:1:uuid')
  let other = await connectClient(app, '20:1:uuid')

  await app.log.add({ type: 'A' }, { users: ['10'] })
  await setTimeout(10)

  expect(actions(receiver)).toEqual([{ type: 'A' }])
  expect(actions(other)).toEqual([])
  let lastAdded = app.log.entries().at(-1)![1].added
  expect(privateMethods(other.node).lastAddedCache).toEqual(lastAdded)
})

it('moves position to the last action of the batch', async () => {
  let app = createServer()
  app.type('A', { access: () => true })

  let other = await connectClient(app, '20:1:uuid')

  void app.log.add({ type: 'A' }, { users: ['10'] })
  void app.log.add({ type: 'A' }, { users: ['10'] })
  await setTimeout(10)

  expect(app.log.entries()).toHaveLength(2)
  expect(actions(other)).toEqual([])
  expect(privateMethods(other.node).lastAddedCache).toEqual(2)
})

it('does not move position on actions without reasons', async () => {
  let app = createServer()
  app.on('preadd', (action, meta) => {
    meta.reasons = []
  })
  app.type('A', { access: () => true })

  let other = await connectClient(app, '20:1:uuid')

  // The action is not stored, so nobody can ask for it after reconnect
  await app.log.add({ type: 'A' }, { users: ['10'] })
  await setTimeout(10)

  expect(app.log.entries()).toEqual([])
  expect(privateMethods(other.node).lastAddedCache).toEqual(0)
})

it('moves the author position to not resend own actions', async () => {
  let app = createServer()
  // In the real server `logux/processed` has no reasons and is not stored
  app.on('preadd', (action, meta) => {
    if (action.type.startsWith('logux/')) meta.reasons = []
  })
  app.type('A', {
    access: () => true,
    resend: () => ({ users: ['10'] })
  })

  let client = await connectClient(app, '10:1:uuid')
  await sendTo(client, [
    'sync',
    1,
    { type: 'A' },
    { id: '1 10:1:uuid', time: 1 }
  ])
  await setTimeout(10)
  expect(actions(client)).toEqual([])

  // The client learns the new log position from `pong`
  await sendTo(client, ['ping', 1])
  let pong = sent(client).find(i => i[0] === 'pong')
  let synced = pong![1]
  expect(synced).toEqual(app.log.entries().at(-1)![1].added)

  // Reconnect with the reported position: the action must not come back
  let restored = await connectClient(app, '10:1:uuid', synced)
  await setTimeout(10)
  expect(actions(restored)).toEqual([])

  // But an outdated position still gets the action
  let outdated = await connectClient(app, '10:1:uuid', 0)
  await setTimeout(10)
  expect(actions(outdated)).toEqual([{ type: 'A' }])
})

it('keeps context', async () => {
  let app = createServer()
  app.type<Action, { a: number }>('A', {
    access(ctx) {
      ctx.data.a = 1
      return true
    },
    finally(ctx) {
      expect(ctx.data.a).toEqual(1)
    },
    process(ctx) {
      expect(ctx.data.a).toEqual(1)
    }
  })

  let client = await connectClient(app, '10:1:uuid')
  await sendTo(client, [
    'sync',
    1,
    { type: 'A' },
    { id: '1 10:1:uuid', time: 1 }
  ])
  await setTimeout(1)

  expect(sentNames(client)).toEqual(['connected', 'sync', 'synced'])
  expect((sent(client)[1]![2] as Action).type).toEqual('logux/processed')
})

it('uses resend for own actions', async () => {
  let app = createServer()
  app.type('FOO', {
    access: () => false,
    resend: () => ({ channels: ['foo'] })
  })
  app.channel('foo', {
    access: () => true
  })
  let client = await connectClient(app, '10:1:uuid')
  await sendTo(client, [
    'sync',
    1,
    { channel: 'foo', type: 'logux/subscribe' },
    { id: '1 10:1:uuid', time: 1 }
  ])
  await setTimeout(10)

  void app.process({ type: 'FOO' })
  await setTimeout(10)
  expect(app.log.entries()[2]![1].channels).toEqual(['foo'])
  expect(sent(client)[3]![2]).toEqual({ type: 'FOO' })

  void app.log.add({ type: 'FOO' })
  await setTimeout(10)
  expect(app.log.entries()[3]![1].channels).not.toBeDefined()
})

it('does not duplicate channel load actions', async () => {
  let app = createServer()
  app.type('FOO', {
    access: () => true,
    resend: () => ({ channels: ['foo'] })
  })
  app.channel('foo', {
    access: () => true,
    async load(ctx) {
      await ctx.sendBack({ type: 'FOO' })
    }
  })
  let client = await connectClient(app, '10:1:uuid')
  await sendTo(client, [
    'sync',
    1,
    { channel: 'foo', type: 'logux/subscribe' },
    { id: '1 10:1:uuid', time: 1 }
  ])
  await setTimeout(10)

  function meta(id: string, time: number): object {
    return { id, subprotocol: 1, time }
  }

  expect(sent(client).slice(1)).toEqual([
    ['sync', 1, { type: 'FOO' }, meta('2', 1)],
    ['sync', 3, { id: '1 10:1:uuid', type: 'logux/processed' }, meta('3', 2)],
    ['synced', 1]
  ])
})

it('allows to return actions', async () => {
  let app = createServer()
  app.channel('a', {
    access: () => true,
    load() {
      return { type: 'A' }
    }
  })
  app.channel('b', {
    access: () => true,
    load() {
      return [{ type: 'B' }]
    }
  })
  app.channel('c', {
    access: () => true,
    load() {
      return [[{ type: 'C' }, { time: 100 }]]
    }
  })
  let client = await connectClient(app, '10:1:uuid')
  await sendTo(client, [
    'sync',
    1,
    { channel: 'a', type: 'logux/subscribe' },
    { id: '1 10:1:uuid', time: 1 }
  ])
  await sendTo(client, [
    'sync',
    2,
    { channel: 'b', type: 'logux/subscribe' },
    { id: '2 10:1:uuid', time: 2 }
  ])
  await sendTo(client, [
    'sync',
    3,
    { channel: 'c', type: 'logux/subscribe' },
    { id: '3 10:1:uuid', time: 3 }
  ])
  await setTimeout(50)

  function meta(id: string, time: number): object {
    return { id, subprotocol: 1, time }
  }

  expect(sent(client).slice(1)).toEqual([
    ['sync', 1, { type: 'A' }, meta('2', 1)],
    ['sync', 3, { id: '1 10:1:uuid', type: 'logux/processed' }, meta('3', 2)],
    ['synced', 1],
    ['sync', 4, { type: 'B' }, meta('4', 3)],
    ['sync', 6, { id: '2 10:1:uuid', type: 'logux/processed' }, meta('5', 4)],
    ['synced', 2],
    ['sync', 7, { type: 'C' }, { ...meta('6', 5), time: 98 }],
    ['sync', 9, { id: '3 10:1:uuid', type: 'logux/processed' }, meta('7', 6)],
    ['synced', 3]
  ])
})

it('sends actions from `load()` in a single message', async () => {
  let app = createServer()
  app.channel('a', {
    access: () => true,
    load() {
      return [{ type: 'A' }, [{ type: 'B' }, { time: 100 }], { type: 'C' }]
    }
  })
  let client = await connectClient(app, '10:1:uuid')
  await sendTo(client, [
    'sync',
    1,
    { channel: 'a', type: 'logux/subscribe' },
    { id: '1 10:1:uuid', time: 1 }
  ])
  await setTimeout(10)

  let syncs = sent(client).filter(i => i[0] === 'sync')
  expect(syncs.length).toEqual(2)
  expect(syncs[0]!.filter((i, index) => index > 1 && index % 2 === 0)).toEqual([
    { type: 'A' },
    { type: 'B' },
    { type: 'C' }
  ])
  expect(syncs[1]!.slice(2, 3)).toEqual([
    { id: '1 10:1:uuid', type: 'logux/processed' }
  ])
})

it('does not process send-back actions', async () => {
  let app = createServer()
  app.channel('a', {
    access: () => true,
    load() {
      return { data: 'load', type: 'A' }
    }
  })

  type DataAction = {
    data: string
    type: 'A'
  }

  let processed: string[] = []
  let resended: string[] = []
  app.type<DataAction>('A', {
    access: () => true,
    process(ctx, action) {
      processed.push(action.data)
    },
    resend(ctx, action) {
      resended.push(action.data)
      return {}
    }
  })

  void app.process({ data: 'server', type: 'A' })
  let client = await connectClient(app, '10:1:uuid')
  await sendTo(client, [
    'sync',
    1,
    { data: 'client', type: 'A' },
    { id: '1 10:1:uuid', time: 1 }
  ])
  await sendTo(client, [
    'sync',
    2,
    { channel: 'a', type: 'logux/subscribe' },
    { id: '2 10:1:uuid', time: 2 }
  ])
  await setTimeout(10)

  expect(resended).toEqual(['server', 'client'])
  expect(processed).toEqual(['server', 'client'])
})

it('restores actions with old ID from history', async () => {
  let app = createServer()
  app.on('preadd', (action, meta) => {
    meta.reasons = []
  })
  let history: [Action, ServerMeta][] = []
  app.channel('a', {
    access: () => true,
    load() {
      return history
    }
  })
  app.type('A', {
    access: () => true,
    process(ctx, action, meta) {
      history.push([action, meta])
    }
  })

  let client1 = await connectClient(app, '10:1:uuid')
  await sendTo(client1, [
    'sync',
    1,
    { type: 'A' },
    { id: '1 10:1:uuid', time: 1 }
  ])

  let client2 = await connectClient(app, '10:1:other')
  await sendTo(client2, [
    'sync',
    2,
    { channel: 'a', type: 'logux/subscribe' },
    { id: '2 10:1:uuid', time: 2 }
  ])
  await setTimeout(10)
  expect(actions(client2)).toEqual([{ type: 'A' }])
})

it('has shortcut to access and process in one callback', async () => {
  let app = createServer()
  app.log.keepActions()

  app.type('FOO', {
    async accessAndProcess(ctx, action, meta) {
      expect(typeof meta.id).toEqual('string')
      expect(action.type).toEqual('FOO')
      await ctx.sendBack({ type: 'REFOO' })
    }
  })
  app.otherType({
    async accessAndProcess(ctx, action, meta) {
      expect(typeof meta.id).toEqual('string')
      expect(typeof action.type).toEqual('string')
      if (action.type === 'BAR') {
        await ctx.sendBack({ type: 'REBAR' })
      }
    }
  })
  app.channel('foo', {
    async accessAndLoad(ctx, action, meta) {
      expect(typeof meta.id).toEqual('string')
      expect(action.type).toEqual('logux/subscribe')
      return { type: 'FOO:load' }
    }
  })
  app.otherChannel({
    accessAndLoad(ctx, action, meta) {
      expect(typeof meta.id).toEqual('string')
      expect(action.type).toEqual('logux/subscribe')
      return [{ type: 'OTHER:load' }]
    }
  })

  let client = await connectClient(app, '10:1:uuid')
  await sendTo(client, [
    'sync',
    1,
    { type: 'FOO' },
    { id: '1 10:1:uuid', time: 1 }
  ])
  await setTimeout(100)
  await sendTo(client, [
    'sync',
    2,
    { type: 'BAR' },
    { id: '2 10:1:uuid', time: 1 }
  ])
  await setTimeout(100)
  await sendTo(client, [
    'sync',
    3,
    { channel: 'foo', type: 'logux/subscribe' },
    { id: '3 10:1:uuid', time: 1 }
  ])
  await setTimeout(100)
  await sendTo(client, [
    'sync',
    4,
    { channel: 'bar', type: 'logux/subscribe' },
    { id: '4 10:1:uuid', time: 1 }
  ])
  await setTimeout(100)

  expect(app.log.actions()).toEqual([
    { type: 'FOO' },
    { type: 'BAR' },
    { channel: 'foo', type: 'logux/subscribe' },
    { channel: 'bar', type: 'logux/subscribe' },
    { type: 'REFOO' },
    { id: '1 10:1:uuid', type: 'logux/processed' },
    { type: 'REBAR' },
    { id: '2 10:1:uuid', type: 'logux/processed' },
    { type: 'FOO:load' },
    { id: '3 10:1:uuid', type: 'logux/processed' },
    { type: 'OTHER:load' },
    { id: '4 10:1:uuid', type: 'logux/processed' }
  ])
})

it('process action exactly once with accessAndProcess callback', async () => {
  let app = createServer()
  app.log.keepActions()

  app.type('FOO', {
    async accessAndProcess(ctx) {
      await ctx.sendBack({ type: 'REFOO' })
    }
  })
  app.otherType({
    async accessAndProcess(ctx, action) {
      if (action.type === 'BAR') {
        await ctx.sendBack({ type: 'REBAR' })
      }
    }
  })

  let client = await connectClient(app, '10:1:uuid')
  await sendTo(client, [
    'sync',
    1,
    { type: 'FOO' },
    { id: '1 10:1:uuid', time: 1 }
  ])
  await setTimeout(100)
  await sendTo(client, [
    'sync',
    2,
    { type: 'BAR' },
    { id: '2 10:1:uuid', time: 1 }
  ])
  await setTimeout(100)

  expect(app.log.actions()).toEqual([
    { type: 'FOO' },
    { type: 'BAR' },
    { type: 'REFOO' },
    { id: '1 10:1:uuid', type: 'logux/processed' },
    { type: 'REBAR' },
    { id: '2 10:1:uuid', type: 'logux/processed' }
  ])
})

it('denies access on 403 error', async () => {
  let app = createServer()
  app.log.keepActions()

  let error404 = new ResponseError(404, '/a')
  let error403 = new ResponseError(403, '/a')
  let error = new Error('test')

  let catched: Error[] = []
  app.on('error', e => {
    catched.push(e)
  })

  app.type('E404', {
    accessAndProcess() {
      throw error404
    }
  })
  app.type('E403', {
    accessAndProcess() {
      throw error403
    }
  })
  app.type('ERROR', {
    async accessAndProcess() {
      throw error
    }
  })

  let client = await connectClient(app, '10:1:uuid')
  await sendTo(client, [
    'sync',
    2,
    { type: 'E404' },
    { id: '1 10:1:uuid', time: 1 }
  ])
  await setTimeout(100)
  await sendTo(client, [
    'sync',
    2,
    { type: 'E403' },
    { id: '2 10:1:uuid', time: 1 }
  ])
  await setTimeout(100)
  await sendTo(client, [
    'sync',
    2,
    { type: 'ERROR' },
    { id: '3 10:1:uuid', time: 1 }
  ])
  await setTimeout(100)
  expect(app.log.actions()).toEqual([
    {
      action: { type: 'E404' },
      id: '1 10:1:uuid',
      reason: 'error',
      type: 'logux/undo'
    },
    {
      action: { type: 'E403' },
      id: '2 10:1:uuid',
      reason: 'denied',
      type: 'logux/undo'
    },
    {
      action: { type: 'ERROR' },
      id: '3 10:1:uuid',
      reason: 'error',
      type: 'logux/undo'
    }
  ])
  expect(catched).toEqual([error404, error])
})

it('undoes action with notFound on 404 error', async () => {
  let app = createServer()
  app.log.keepActions()

  let error500 = new ResponseError(500, '/a')
  let error404 = new ResponseError(404, '/a')
  let error403 = new ResponseError(403, '/a')
  let error = new Error('test')

  let catched: Error[] = []
  app.on('error', e => {
    catched.push(e)
  })

  app.channel('e500', {
    accessAndLoad() {
      throw error500
    }
  })
  app.channel('e404', {
    accessAndLoad() {
      throw error404
    }
  })
  app.channel('e403', {
    accessAndLoad() {
      throw error403
    }
  })
  app.channel('error', {
    accessAndLoad() {
      throw error
    }
  })

  let client = await connectClient(app, '10:1:uuid')
  await sendTo(client, [
    'sync',
    2,
    { channel: 'e500', type: 'logux/subscribe' },
    { id: '1 10:1:uuid', time: 1 }
  ])
  await setTimeout(100)
  await sendTo(client, [
    'sync',
    2,
    { channel: 'e404', type: 'logux/subscribe' },
    { id: '2 10:1:uuid', time: 1 }
  ])
  await setTimeout(100)
  await sendTo(client, [
    'sync',
    2,
    { channel: 'e403', type: 'logux/subscribe' },
    { id: '3 10:1:uuid', time: 1 }
  ])
  await setTimeout(100)
  await sendTo(client, [
    'sync',
    2,
    { channel: 'error', type: 'logux/subscribe' },
    { id: '4 10:1:uuid', time: 1 }
  ])
  await setTimeout(100)
  // Failed actions are not published, only their answers
  expect(app.log.actions()).toEqual([
    {
      action: { channel: 'e500', type: 'logux/subscribe' },
      id: '1 10:1:uuid',
      reason: 'error',
      type: 'logux/undo'
    },
    {
      action: { channel: 'e404', type: 'logux/subscribe' },
      id: '2 10:1:uuid',
      reason: 'notFound',
      type: 'logux/undo'
    },
    {
      action: { channel: 'e403', type: 'logux/subscribe' },
      id: '3 10:1:uuid',
      reason: 'denied',
      type: 'logux/undo'
    },
    {
      action: { channel: 'error', type: 'logux/subscribe' },
      id: '4 10:1:uuid',
      reason: 'error',
      type: 'logux/undo'
    }
  ])
  expect(catched).toEqual([error500, error])
})

it('allows to throws LoguxNotFoundError', async () => {
  let app = createServer()
  app.log.keepActions()

  let catched: Error[] = []
  app.on('error', e => {
    catched.push(e)
  })

  app.channel('notFound', {
    accessAndLoad() {
      throw new LoguxNotFoundError()
    }
  })

  let client = await connectClient(app, '10:1:uuid')
  await sendTo(client, [
    'sync',
    2,
    { channel: 'notFound', type: 'logux/subscribe' },
    { id: '2 10:1:uuid', time: 1 }
  ])
  await setTimeout(100)
  expect(app.log.actions()).toEqual([
    {
      action: { channel: 'notFound', type: 'logux/subscribe' },
      id: '2 10:1:uuid',
      reason: 'notFound',
      type: 'logux/undo'
    }
  ])
})

it('undoes all other actions in a queue if error in one action occurs', async () => {
  let app = createServer()
  let calls: string[] = []
  let errors: string[] = []
  app.on('error', e => {
    errors.push(e.message)
  })
  app.type(
    'GOOD 0',
    {
      access: () => true,
      process() {
        calls.push('GOOD 0')
      }
    },
    { queue: '1' }
  )
  app.type(
    'BAD',
    {
      access: () => true,
      async process() {
        await setTimeout(50)
        calls.push('BAD')
        throw new Error('BAD')
      }
    },
    { queue: '1' }
  )
  app.type(
    'GOOD 1',
    {
      access: () => true,
      process() {
        calls.push('GOOD 1')
      }
    },
    { queue: '1' }
  )
  app.type(
    'GOOD 2',
    {
      access: () => true,
      process() {
        calls.push('GOOD 2')
      }
    },
    { queue: '1' }
  )

  let client = await connectClient(app, '10:client:uuid')
  await sendTo(client, [
    'sync',
    3,
    { type: 'GOOD 0' },
    { id: '1 10:client:other', time: 1 },
    { type: 'BAD' },
    { id: '2 10:client:other', time: 1 },
    { type: 'GOOD 1' },
    { id: '3 10:client:other', time: 1 },
    { type: 'GOOD 2' },
    { id: '4 10:client:other', time: 1 }
  ])
  await setTimeout(50)

  expect(errors).toEqual(['BAD'])
  expect(calls).toEqual(['GOOD 0', 'BAD'])
})

it('does not add action with same ID to the queue', async () => {
  let app = createServer()
  let errors: string[] = []
  let calls: string[] = []
  app.on('error', e => {
    errors.push(e.message)
  })
  app.type(
    'FOO',
    {
      access: () => true,
      process: () => {
        calls.push('FOO')
      }
    },
    { queue: '1' }
  )
  app.type(
    'BAR',
    {
      access: () => true,
      process: () => {
        calls.push('BAR')
      }
    },
    { queue: '1' }
  )
  app.type(
    'BAZ',
    {
      access: () => true,
      process: () => {
        calls.push('BAZ')
      }
    },
    { queue: '2' }
  )
  app.type(
    'BOM',
    {
      access: () => true,
      process: () => {
        calls.push('BOM')
      }
    },
    { queue: '2' }
  )

  let client = await connectClient(app, '10:client:uuid')
  await sendTo(client, [
    'sync',
    4,
    { type: 'FOO' },
    { id: '1 10:client:other', time: 1 },
    { type: 'BAR' },
    { id: '1 10:client:other', time: 1 },
    { type: 'BAZ' },
    { id: '1 10:client:other', time: 1 },
    { type: 'BOM' },
    { id: '2 10:client:other', time: 1 }
  ])

  expect(errors).toEqual([])
  expect(calls).toEqual(['FOO', 'BOM'])
})

it('answers the re-sent action again and keeps the queue working', async () => {
  let app = createServer()
  let processed: number[] = []
  app.type<{ n: number; type: 'x' }>('x', {
    access: () => true,
    process(ctx, action) {
      processed.push(action.n)
    }
  })

  let client = await connectClient(app, '10:client:uuid')
  async function send(n: number, time: number): Promise<void> {
    await sendTo(client, [
      'sync',
      time,
      { n, type: 'x' },
      { id: `${time} 10:client:uuid`, time }
    ])
  }

  await send(1, 1)
  await setTimeout(50)
  await send(1, 1)
  await setTimeout(50)

  expect(processed).toEqual([1])
  expect(privateMethods(app).runner.byId.size).toEqual(0)
  expect(
    sent(client)
      .filter(msg => msg[0] === 'sync')
      .map(msg => (msg[2] as Action).type)
  ).toEqual(['logux/processed', 'logux/processed'])

  await send(2, 2)
  await setTimeout(50)

  expect(processed).toEqual([1, 2])
  expect(sent(client).filter(msg => msg[0] === 'synced')).toEqual([
    ['synced', 1],
    ['synced', 1],
    ['synced', 2]
  ])
})

it('releases the queue by the timeout', async () => {
  let app = createServer({ queueTimeout: 100 })
  let errors: string[] = []
  app.on('error', e => {
    errors.push(e.message)
  })
  let processed: number[] = []
  app.type<{ hang?: boolean; n: number; type: 'x' }>('x', {
    access: () => true,
    async process(ctx, action) {
      if (action.hang) await new Promise(() => {})
      processed.push(action.n)
    }
  })

  let client = await connectClient(app, '10:client:uuid')
  // `synced` comes after the terminal answer, so the actions are sent
  // in a single message to be in the queue together
  void sendTo(client, [
    'sync',
    2,
    { hang: true, n: 1, type: 'x' },
    { id: '1 10:client:uuid', time: 1 },
    { n: 2, type: 'x' },
    { id: '2 10:client:uuid', time: 2 }
  ])
  await setTimeout(300)

  expect(errors).toEqual([
    'Action "1 10:client:uuid" was not processed in 100 ms'
  ])
  expect(privateMethods(app).runner.byId.size).toEqual(0)
  expect(
    sent(client)
      .filter(
        msg => msg[0] === 'sync' && (msg[2] as Action).type === 'logux/undo'
      )
      .map(msg => (msg[2] as any).id)
  ).toEqual(['1 10:client:uuid', '2 10:client:uuid'])
  expect(sent(client).filter(msg => msg[0] === 'synced')).toEqual([
    ['synced', 2]
  ])

  await sendTo(client, [
    'sync',
    3,
    { n: 3, type: 'x' },
    { id: '3 10:client:uuid', time: 3 }
  ])
  await setTimeout(50)

  expect(processed).toEqual([3])
})

it('releases the queue on the re-sent action without the answer', async () => {
  let test = createReporter()
  let errors: string[] = []
  test.app.on('error', e => {
    errors.push(e.message)
  })
  let processed: number[] = []
  test.app.type<{ n: number; type: 'x' }>('x', {
    access: () => true,
    process(ctx, action) {
      if (action.n === 1) throw new Error('x')
      processed.push(action.n)
    }
  })

  let client = await connectClient(test.app, '10:client:uuid')
  async function send(n: number, time: number): Promise<void> {
    await sendTo(client, [
      'sync',
      time,
      { n, type: 'x' },
      { id: `${time} 10:client:uuid`, time }
    ])
  }

  await send(1, 1)
  await setTimeout(10)
  expect(errors).toEqual(['x'])
  await send(1, 1)
  await setTimeout(10)

  expect(processed).toEqual([])
  expect(privateMethods(test.app).runner.byId.size).toEqual(0)
  expect(test.reports.filter(i => i[0] === 'duplicate')).toEqual([
    ['duplicate', { actionId: '1 10:client:uuid' }]
  ])

  await send(2, 2)
  await setTimeout(10)
  expect(processed).toEqual([2])
})

it('does not undo actions in one queue if error occurs in another queue', async () => {
  let app = createServer()
  let calls: string[] = []
  let errors: string[] = []
  app.on('error', e => {
    errors.push(e.message)
  })
  app.type(
    'BAD',
    {
      access: () => true,
      process() {
        calls.push('BAD')
        throw new Error('BAD')
      }
    },
    { queue: '1' }
  )
  app.type(
    'GOOD 1',
    {
      access: () => true,
      async process() {
        await setTimeout(30)
        calls.push('GOOD 1')
      }
    },
    { queue: '2' }
  )
  app.type(
    'GOOD 2',
    {
      access: () => true,
      process() {
        calls.push('GOOD 2')
      }
    },
    { queue: '2' }
  )

  let client = await connectClient(app, '10:client:uuid')
  await sendTo(client, [
    'sync',
    3,
    { type: 'BAD' },
    { id: '1 10:client:other', time: 1 },
    { type: 'GOOD 1' },
    { id: '2 10:client:other', time: 1 },
    { type: 'GOOD 2' },
    { id: '3 10:client:other', time: 1 }
  ])
  await setTimeout(50)

  expect(errors).toEqual(['BAD'])
  expect(calls).toEqual(['BAD', 'GOOD 1', 'GOOD 2'])
})

it('calls access, resend and process in a queue', async () => {
  let app = createServer()
  let calls: string[] = []
  app.type('FOO', {
    async access() {
      await setTimeout(50)
      calls.push('FOO ACCESS')
      return true
    },
    async process() {
      await setTimeout(50)
      calls.push('FOO PROCESS')
    },
    async resend() {
      await setTimeout(50)
      calls.push('FOO RESEND')
      return ''
    }
  })
  app.type('BAR', {
    async access() {
      calls.push('BAR ACCESS')
      return true
    },
    async process() {
      calls.push('BAR PROCESS')
    },
    async resend() {
      calls.push('BAR RESEND')
      return ''
    }
  })

  let client = await connectClient(app, '10:client:uuid')
  await sendTo(client, [
    'sync',
    2,
    { type: 'FOO' },
    { id: '1 10:client:other', time: 1 },
    { type: 'BAR' },
    { id: '2 10:client:other', time: 1 }
  ])
  await setTimeout(200)

  expect(calls).toEqual([
    'FOO ACCESS',
    'FOO RESEND',
    'FOO PROCESS',
    'BAR ACCESS',
    'BAR RESEND',
    'BAR PROCESS'
  ])
})

it('undoes all other actions in a queue if some action should be undone', async () => {
  let test = createReporter()
  test.app.type('FOO', {
    access: () => false
  })
  test.app.type('BAR', {
    access: () => true
  })

  let client = await connectClient(test.app)
  await sendTo(client, [
    'sync',
    3,
    { type: 'FOO' },
    { id: '1 10:uuid', time: 1 },
    { type: 'BAR' },
    { id: '2 10:uuid', time: 1 }
  ])

  expect(test.names).toEqual([
    'connect',
    'authenticated',
    'denied',
    'add',
    'add'
  ])
  expect(test.app.log.actions()).toEqual([
    {
      action: { type: 'FOO' },
      id: '1 10:uuid',
      reason: 'denied',
      type: 'logux/undo'
    },
    {
      action: { type: 'BAR' },
      id: '2 10:uuid',
      reason: 'error',
      type: 'logux/undo'
    }
  ])
})

it('all actions are processed before destroy', async () => {
  let app = createServer()
  let calls: string[] = []
  app.type(
    'queue 1 task 1',
    {
      async access() {
        return true
      },
      async process() {
        await setTimeout(30)
        calls.push('queue 1 task 1')
      }
    },
    { queue: '1' }
  )
  app.type(
    'queue 1 task 2',
    {
      async access() {
        return true
      },
      async process() {
        await setTimeout(30)
        calls.push('queue 1 task 2')
      }
    },
    { queue: '1' }
  )
  app.type(
    'queue 2 task 1',
    {
      async access() {
        await setTimeout(50)
        return true
      },
      async process() {
        calls.push('queue 2 task 1')
      }
    },
    { queue: '2' }
  )
  app.type(
    'queue 2 task 2',
    {
      async access() {
        return true
      },
      async process() {
        calls.push('queue 2 task 2')
      }
    },
    { queue: '2' }
  )
  app.type('during destroy', {
    async access() {
      return true
    },
    async process() {
      calls.push('during destroy')
    }
  })

  let client = await connectClient(app, '10:client:uuid')
  sendTo(client, [
    'sync',
    4,
    { type: 'queue 1 task 1' },
    { id: `1 ${client.nodeId!}`, time: 1 },
    { type: 'queue 1 task 2' },
    { id: `2 ${client.nodeId!}`, time: 1 },
    { type: 'queue 2 task 1' },
    { id: `3 ${client.nodeId!}`, time: 1 },
    { type: 'queue 2 task 2' },
    { id: `4 ${client.nodeId!}`, time: 1 }
  ])
  await setTimeout(10)
  await app.destroy()

  expect(calls).toEqual([
    'queue 1 task 1',
    'queue 2 task 1',
    'queue 2 task 2',
    'queue 1 task 2'
  ])
})

it('does not start the next action before the previous write', async () => {
  let store = new SlowStore()
  let app = createServer({ store })
  let calls: string[] = []
  app.type('A', {
    access() {
      calls.push('access A')
      return true
    },
    process() {
      calls.push('process A')
    }
  })
  app.type('B', {
    access() {
      calls.push('access B')
      return true
    },
    process() {
      calls.push('process B')
    }
  })

  let client = await connectClient(app, '10:client:uuid')
  store.delay = 100
  void sendTo(client, [
    'sync',
    2,
    { type: 'A' },
    { id: '1 10:client:uuid', time: 1 },
    { type: 'B' },
    { id: '2 10:client:uuid', time: 2 }
  ])
  await setTimeout(50)

  // The write of A is not deferred to the end of the message
  expect(calls).toEqual(['access A', 'process A'])

  await setTimeout(400)
  expect(calls).toEqual(['access A', 'process A', 'access B', 'process B'])
})

it('cancels the queue on unknown type and wrong channel', async () => {
  let app = createServer()
  let processed: string[] = []
  app.type('GOOD', {
    access: () => true,
    process() {
      processed.push('GOOD')
    }
  })

  let client = await connectClient(app, '10:client:uuid')
  await sendTo(client, [
    'sync',
    2,
    { type: 'UNKNOWN' },
    { id: '1 10:client:uuid', time: 1 },
    { type: 'GOOD' },
    { id: '2 10:client:uuid', time: 2 }
  ])
  await setTimeout(50)

  expect(processed).toEqual([])
  expect(
    app.log
      .actions()
      .filter(i => i.type === 'logux/undo')
      .map(i => (i as any).reason)
  ).toEqual(['unknownType', 'error'])

  await sendTo(client, [
    'sync',
    4,
    { channel: 'unknown', type: 'logux/subscribe' },
    { id: '3 10:client:uuid', time: 3 },
    { type: 'GOOD' },
    { id: '4 10:client:uuid', time: 4 }
  ])
  await setTimeout(50)

  expect(processed).toEqual([])
  expect(
    app.log
      .actions()
      .filter(i => i.type === 'logux/undo')
      .map(i => (i as any).reason)
  ).toEqual(['unknownType', 'error', 'wrongChannel', 'error'])
})

it('runs the subscription again after the reconnect', async () => {
  let app = createServer()
  let loaded = 0
  app.channel('a', {
    access: () => true,
    load() {
      loaded += 1
    }
  })

  let client1 = await connectClient(app, '10:client:uuid')
  await sendTo(client1, [
    'sync',
    1,
    { channel: 'a', type: 'logux/subscribe' },
    { id: '1 10:client:uuid', time: 1 }
  ])
  expect(loaded).toEqual(1)
  expect(Object.keys(app.subscribers.a!)).toEqual(['10:client:uuid'])

  // The new connection re-sends the unacknowledged request ID
  let client2 = await connectClient(app, '10:client:uuid')
  expect(app.subscribers).toEqual({})
  await sendTo(client2, [
    'sync',
    1,
    { channel: 'a', type: 'logux/subscribe' },
    { id: '1 10:client:uuid', time: 1 }
  ])
  await setTimeout(10)
  expect(loaded).toEqual(2)
  expect(Object.keys(app.subscribers.a!)).toEqual(['10:client:uuid'])

  // A fresh request ID is an ordinary new task
  await sendTo(client2, [
    'sync',
    2,
    { channel: 'a', type: 'logux/subscribe' },
    { id: '2 10:client:uuid', time: 2 }
  ])
  await setTimeout(10)
  expect(loaded).toEqual(3)
})

it('shares the task with the duplicate of the same connection', async () => {
  let app = createServer()
  let loaded = 0
  app.channel('a', {
    access: () => true,
    async load() {
      await setTimeout(10)
      loaded += 1
    }
  })

  let client = await connectClient(app, '10:client:uuid')
  void sendTo(client, [
    'sync',
    1,
    { channel: 'a', type: 'logux/subscribe' },
    { id: '1 10:client:uuid', time: 1 }
  ])
  void sendTo(client, [
    'sync',
    1,
    { channel: 'a', type: 'logux/subscribe' },
    { id: '1 10:client:uuid', time: 1 }
  ])
  await setTimeout(50)

  expect(loaded).toEqual(1)
})

it('recognizes channel regex', async () => {
  let app = createServer()
  let calls: string[] = []
  app.channel(/ba./, {
    access: () => true,
    load: (_, action) => {
      calls.push(action.channel)
    }
  })

  let client = await connectClient(app, '10:client:uuid')
  await sendTo(client, [
    'sync',
    3,
    { channel: 'bar', type: 'logux/subscribe' },
    { id: `1 ${client.nodeId || ''}`, time: 1 },
    { channel: 'baz', type: 'logux/subscribe' },
    { id: `2 ${client.nodeId || ''}`, time: 1 },
    { channel: 'bom', type: 'logux/subscribe' },
    { id: `3 ${client.nodeId || ''}`, time: 1 }
  ])

  expect(calls).toEqual(['bar', 'baz'])
})

it('recognizes channel pattern', async () => {
  let app = createServer()
  let calls: string[] = []
  app.channel('/api/users/:id', {
    access: () => true,
    load: (_, action) => {
      calls.push(action.channel)
    }
  })

  let client = await connectClient(app, '10:client:uuid')
  await sendTo(client, [
    'sync',
    3,
    { channel: '/api/users/5', type: 'logux/subscribe' },
    { id: `1 ${client.nodeId || ''}`, time: 1 },
    { channel: '/api/users/10', type: 'logux/subscribe' },
    { id: `2 ${client.nodeId || ''}`, time: 1 },
    { channel: '/api/users/10/9/8', type: 'logux/subscribe' },
    { id: `3 ${client.nodeId || ''}`, time: 1 }
  ])

  expect(calls).toEqual(['/api/users/5', '/api/users/10'])
})

it('removes empty queues', async () => {
  let app = createServer()
  app.type('FOO', {
    access: () => true,
    process: async () => {
      await setTimeout(50)
    }
  })
  app.type('BAR', {
    access: () => true
  })

  let client = await connectClient(app, '10:client:uuid')
  sendTo(client, [
    'sync',
    2,
    { type: 'FOO' },
    { id: '1 10:client:uuid', time: 1 },
    { type: 'BAR' },
    { id: '2 10:client:uuid', time: 1 }
  ])

  await setTimeout(10)
  expect(privateMethods(app).runner.queues.size).toEqual(1)
  await setTimeout(50)
  expect(privateMethods(app).runner.queues.size).toEqual(0)
})

it('replaces Node class if necessary', async () => {
  class OtherNode extends FilteredNode {
    override async syncSinceQuery(): Promise<{
      added: number
      entries: [Action, Meta][]
    }> {
      return {
        added: 0,
        entries: [
          [
            { type: 'FOO' },
            { added: 0, id: '1 server:uuid', reasons: [], time: 1 }
          ]
        ]
      }
    }
  }
  let app = createServer({
    Node: OtherNode
  })

  let client = await connectClient(app, '10:client:uuid')
  await setTimeout(10)
  expect(actions(client)).toEqual([{ type: 'FOO' }])
})

it('splits initial actions into messages', async () => {
  let app = createServer({ syncBatch: 60 })
  app.sendOnConnect(async () => {
    let entries: [Action, ServerMeta][] = []
    for (let i = 250; i > 0; i--) {
      entries.push([
        { type: 'OLD' },
        { added: i, id: `${i} server:x`, reasons: [], server: '', time: i }
      ])
    }
    return entries
  })

  let client = await connectClient(app, '10:client:uuid')
  await setTimeout(10)

  let syncs = sent(client).filter(i => i[0] === 'sync')
  // `logux/prepare` takes a place in the first message
  expect(syncs.map(i => (i.length - 2) / 2)).toEqual([60, 60, 60, 60, 11])
  // Every message reports its own position, so the client will not lose
  // the actions of the next messages after the disconnect in the middle
  expect(syncs.map(i => i[1])).toEqual([59, 119, 179, 239, 250])
  expect(syncs[0]![2]).toEqual({ actions: 250, type: 'logux/prepare' })
})

it('allows to change how server loads initial actions', async () => {
  let app = createServer({})
  app.sendOnConnect(async (ctx, lastSync) => {
    expect(ctx.clientId).toEqual('10:client')
    expect(ctx.subprotocol).toEqual(1)
    expect(lastSync).toEqual(0)
    return [
      [
        { type: 'FOO' },
        { added: 0, id: '1 server:uuid', reasons: [], server: '', time: 2 }
      ],
      [
        { type: 'BAR' },
        { added: 0, id: '1 server:uuid', reasons: [], server: '', time: 1 }
      ]
    ]
  })
  let client = await connectClient(app, '10:client:uuid')
  await setTimeout(10)
  expect(actions(client)).toEqual([{ type: 'BAR' }, { type: 'FOO' }])
})
