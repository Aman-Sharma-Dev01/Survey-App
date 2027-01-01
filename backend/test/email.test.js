import test from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import express from 'express';
import { once } from 'node:events';
import { sendEmail, sendContactEmail } from '../utils/emailService.js';
import contact from '../routes/contactRoutes.js';
import auth from '../routes/authRoutes.js';
import Contact from '../models/Contact.js';
import User from '../models/User.js';

test('Brevo outage only affects email-dependent operations', async t => {
    process.env.EMAIL_ENABLED = 'true';
    process.env.BREVO_FROM_EMAIL = 'sender@example.org';
    process.env.BREVO_API_KEY = '';
    const post = t.mock.method(axios, 'post', async () => {
        throw { response: { status: 402 } };
    });
    const body = { name: 'Test', email: 'test@example.org', message: 'Hello' };
    assert.equal(await sendContactEmail(body), false);
    process.env.BREVO_API_KEY = 'test';
    process.env.EMAIL_ENABLED = 'false';
    assert.equal(await sendEmail({ to: body.email }), false);
    assert.equal(post.mock.callCount(), 0);
    process.env.EMAIL_ENABLED = 'true';

    const save = t.mock.method(Contact, 'create', async () => ({ _id: 'test' }));
    t.mock.method(User, 'findOne', async () => ({
        ...body, generateResetPasswordToken: () => 'reset', save: async () => {},
        verificationToken: 'verify', password: 'hash', matchPassword: async () => true
    }));
    const app = express();
    app.use(express.json());
    app.use('/contact', contact);
    app.use('/auth', auth);
    const server = app.listen(0, '127.0.0.1');
    t.after(() => server.close());
    await once(server, 'listening');
    const request = path => fetch('http://127.0.0.1:' + server.address().port + path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, password: 'test' })
    });

    const now = Date.now();
    const clock = t.mock.method(Date, 'now', () => now);
    assert.equal((await request('/auth/forgot-password')).status, 503);
    assert.equal((await request('/auth/register')).status, 503);
    assert.equal((await request('/contact')).status, 200);
    assert.equal(save.mock.callCount(), 1);
    assert.equal(post.mock.callCount(), 1);
    assert.ok(post.mock.calls[0].arguments[2].signal instanceof AbortSignal);

    clock.mock.mockImplementation(() => now + 61000);
    post.mock.mockImplementation(async () => ({}));
    assert.equal((await request('/auth/register')).status, 200);
    assert.equal(await sendContactEmail(body), true);
    assert.equal(post.mock.calls.at(-1).arguments[1].replyTo.email, body.email);
});
