import nodemailer, { type Transporter } from 'nodemailer'

export interface Email {
  to: string
  subject: string
  text: string
  html?: string
}

/** Sends email. SMTP for real (Mailpit locally); the in-memory one records messages for tests. */
export interface Mailer {
  send(email: Email): Promise<void>
}

export interface SmtpConfig {
  host: string
  port: number
  secure: boolean
  user?: string
  pass?: string
  from: string
}

export class SmtpMailer implements Mailer {
  private readonly transport: Transporter
  private readonly from: string

  constructor(config: SmtpConfig) {
    this.from = config.from
    this.transport = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: config.user && config.pass ? { user: config.user, pass: config.pass } : undefined,
      // Never let a slow mail server hold a request or a worker for long.
      connectionTimeout: 5_000,
      greetingTimeout: 5_000,
      socketTimeout: 10_000,
    })
  }

  async send(email: Email): Promise<void> {
    await this.transport.sendMail({ from: this.from, ...email })
  }

  close() {
    this.transport.close()
  }
}

export class MemoryMailer implements Mailer {
  readonly sent: Email[] = []

  async send(email: Email): Promise<void> {
    this.sent.push(email)
  }

  /** The last email to an address, for tests. */
  lastTo(address: string): Email | undefined {
    return this.sent.filter((e) => e.to === address).at(-1)
  }
}
