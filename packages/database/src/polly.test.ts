import { inspect } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PollyError,
  awsAmzDate,
  describePollyError,
  escapeXml,
  pcmToWav,
  pollyCredentials,
  pollyDescribeVoices,
  pollyErrorFromResponse,
  pollyErrorUnbilled,
  pollyMonthlyCharLimit,
  pollyRate,
  pollySpeechText,
  pollySynthesize,
  pollyUsageChars,
  signAwsV4,
} from './polly';

// AWS's published example credentials (SigV4 test suite / docs), not real keys.
const ACCESS_KEY = 'AKIDEXAMPLE';
const SECRET = 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY';
const env = {
  AWS_POLLY_ACCESS_KEY_ID: ACCESS_KEY,
  AWS_POLLY_SECRET_ACCESS_KEY: SECRET,
  AWS_POLLY_REGION: 'eu-west-2',
};

const vector = {
  host: 'example.amazonaws.com',
  path: '/',
  service: 'service',
  region: 'us-east-1',
  accessKeyId: ACCESS_KEY,
  secretAccessKey: SECRET,
  amzDate: '20150830T123600Z',
  signContentSha256: false,
};

describe('signAwsV4', () => {
  // aws4_testsuite get-vanilla-query-order-key-case (query sorted by key).
  it('matches the AWS test suite for a GET with a query', () => {
    const headers = signAwsV4({
      ...vector,
      method: 'GET',
      query: { Param2: 'value2', Param1: 'value1' },
    });
    expect(headers).toEqual({
      authorization:
        'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500',
      'x-amz-date': '20150830T123600Z',
    });
  });

  // aws4_testsuite post-x-www-form-urlencoded (signed content-type + body).
  it('matches the AWS test suite for a POST with a body', () => {
    const headers = signAwsV4({
      ...vector,
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'Param1=value1',
    });
    expect(headers.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=ff11897932ad3f4e8b18135d722051e5ac45fc38421b1da7b9d196a0fe09473a',
    );
  });

  // The IAM ListUsers walkthrough from AWS's SigV4 docs.
  it('matches the IAM ListUsers example', () => {
    const headers = signAwsV4({
      ...vector,
      method: 'GET',
      host: 'iam.amazonaws.com',
      service: 'iam',
      query: { Action: 'ListUsers', Version: '2010-05-08' },
      headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' },
    });
    expect(headers.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7',
    );
  });

  it('signs x-amz-content-sha256 by default and refuses a bad date', () => {
    const headers = signAwsV4({ ...vector, method: 'GET', signContentSha256: undefined });
    expect(headers['x-amz-content-sha256']).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(headers.authorization).toContain('SignedHeaders=host;x-amz-content-sha256;x-amz-date,');
    expect(() => signAwsV4({ ...vector, method: 'GET', amzDate: '2015-08-30' })).toThrow();
  });

  it('formats the request time', () => {
    expect(awsAmzDate(new Date('2015-08-30T12:36:00.123Z'))).toBe('20150830T123600Z');
  });
});

describe('pcmToWav', () => {
  it('writes a 44-byte PCM header around the samples', () => {
    const pcm = Buffer.from([1, 2, 3, 4, 5, 6]);
    const wav = pcmToWav(pcm, 16_000);
    expect(wav.length).toBe(50);
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.readUInt32LE(4)).toBe(36 + 6);
    expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
    expect(wav.toString('ascii', 12, 16)).toBe('fmt ');
    expect(wav.readUInt32LE(16)).toBe(16);
    expect(wav.readUInt16LE(20)).toBe(1); // PCM
    expect(wav.readUInt16LE(22)).toBe(1); // mono
    expect(wav.readUInt32LE(24)).toBe(16_000);
    expect(wav.readUInt32LE(28)).toBe(32_000); // byte rate
    expect(wav.readUInt16LE(32)).toBe(2); // block align
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.toString('ascii', 36, 40)).toBe('data');
    expect(wav.readUInt32LE(40)).toBe(6);
    expect([...wav.subarray(44)]).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe('text', () => {
  it('escapes everything XML cares about', () => {
    expect(escapeXml(`a & b < c > d " e ' f`)).toBe('a &amp; b &lt; c &gt; d &quot; e &apos; f');
  });

  it('sends plain text at normal speed', () => {
    expect(pollySpeechText('<hi> & bye', 1)).toEqual({ Text: '<hi> & bye', TextType: 'text' });
    expect(pollySpeechText('hi', 1.004)).toEqual({ Text: 'hi', TextType: 'text' });
  });

  it('wraps other speeds in escaped SSML so viewers cannot inject tags', () => {
    const { Text, TextType } = pollySpeechText('hi</prosody><break time="10s"/>', 1.2);
    expect(TextType).toBe('ssml');
    expect(Text).toBe(
      '<speak><prosody rate="120%">hi&lt;/prosody&gt;&lt;break time=&quot;10s&quot;/&gt;</prosody></speak>',
    );
    expect(Text.match(/<break/g)).toBeNull();
  });

  it('maps speed to a 70–150% rate', () => {
    expect(pollyRate(1)).toBe(100);
    expect(pollyRate(0.7)).toBe(70);
    expect(pollyRate(1.5)).toBe(150);
    expect(pollyRate(1.234)).toBe(123);
    expect(pollyRate(0.1)).toBe(70);
    expect(pollyRate(3)).toBe(150);
    expect(pollyRate(Number.NaN)).toBe(100);
  });

  it('bills the spoken text only', () => {
    expect(pollyUsageChars('hello there')).toBe(11);
    expect(pollyUsageChars('')).toBe(0);
  });
});

describe('errors', () => {
  it('reads the AWS error type from the body or the header', () => {
    const fromBody = pollyErrorFromResponse(
      400,
      null,
      JSON.stringify({
        __type: 'com.amazonaws.polly#TextLengthExceededException',
        message: 'Too long',
      }),
    );
    expect(fromBody).toBeInstanceOf(PollyError);
    expect(fromBody.status).toBe(400);
    expect(fromBody.code).toBe('TextLengthExceededException');
    expect(fromBody.awsMessage).toBe('Too long');

    const fromHeader = pollyErrorFromResponse(
      403,
      'UnrecognizedClientException:http://internal.amazon.com/coral/com.amazon.coral.service/',
      '{"Message":"The security token included in the request is invalid."}',
    );
    expect(fromHeader.code).toBe('UnrecognizedClientException');
    expect(fromHeader.awsMessage).toBe('The security token included in the request is invalid.');

    const html = pollyErrorFromResponse(502, null, '<html>Bad gateway</html>');
    expect(html.code).toBe('UnknownError');
    expect(html.awsMessage).toBe('');
  });

  it('never echoes credentials', () => {
    const err = pollyErrorFromResponse(
      403,
      null,
      JSON.stringify({
        __type: 'InvalidSignatureException',
        message: `Key ${ACCESS_KEY} with ${SECRET} or AKIAIOSFODNN7EXAMPLE failed.\nThe Canonical String for this request should have been\nPOST /v1/speech`,
      }),
      [ACCESS_KEY, SECRET],
    );
    const text = `${err.message} ${err.awsMessage} ${JSON.stringify(err)} ${inspect(err)}`;
    expect(text).not.toContain(ACCESS_KEY);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(text).not.toContain('Canonical');
    expect(err.awsMessage).toBe('Key [redacted] with [redacted] or [redacted] failed.');
  });

  it('turns failures into plain messages', () => {
    expect(describePollyError(new PollyError(403, 'UnrecognizedClientException'))).toBe(
      'AWS rejected the key',
    );
    expect(describePollyError(new PollyError(400, 'AccessDeniedException'))).toBe(
      'AWS rejected the key',
    );
    expect(
      describePollyError(
        new PollyError(
          403,
          'AccessDeniedException',
          'User: arn:aws:iam::1:user/hopps-tts is not authorized to perform: polly:SynthesizeSpeech with an explicit deny in a service control policy: arn:aws:organizations::2:policy/o-x/p-y',
        ),
      ),
    ).toBe("AWS blocks Polly in this region (set AWS_POLLY_REGION to the account's region)");
    expect(describePollyError(new PollyError(0, 'NotConfigured'))).toBe('No AWS key is set');
    expect(describePollyError(new PollyError(400, 'ThrottlingException'))).toBe(
      'AWS is busy (too many requests)',
    );
    expect(describePollyError(new PollyError(503, 'ServiceFailureException'))).toBe(
      'Amazon Polly is having problems',
    );
    expect(describePollyError(new DOMException('aborted', 'TimeoutError'))).toBe(
      'Amazon Polly took too long',
    );
    expect(describePollyError(new TypeError('fetch failed'))).toBe("AWS isn't reachable");
  });

  it('points at the clock when AWS says the signature expired or is early', () => {
    const expired = pollyErrorFromResponse(
      403,
      'InvalidSignatureException:http://internal.amazon.com/coral/com.amazon.coral.service/',
      JSON.stringify({
        message:
          'Signature expired: 20261117T120000Z is now earlier than 20261117T121000Z (20261117T122500Z - 5 min.)',
      }),
    );
    expect(describePollyError(expired)).toBe("AWS rejected the request (check the server's clock)");
    const early = new PollyError(
      403,
      'InvalidSignatureException',
      'Signature not yet current: 20261117T130000Z is still later than 20261117T125500Z (20261117T125000Z + 5 min.)',
    );
    expect(describePollyError(early)).toBe("AWS rejected the request (check the server's clock)");
    expect(
      describePollyError(
        new PollyError(403, 'InvalidSignatureException', 'The request signature we calculated'),
      ),
    ).toBe('AWS rejected the key');
  });

  it('only counts a call as unbilled when it was never sent or AWS refused it', () => {
    expect(pollyErrorUnbilled(new PollyError(0, 'NotConfigured'))).toBe(true);
    expect(pollyErrorUnbilled(new PollyError(403, 'UnrecognizedClientException'))).toBe(true);
    expect(pollyErrorUnbilled(new PollyError(400, 'ThrottlingException'))).toBe(true);
    expect(pollyErrorUnbilled(new PollyError(503, 'ServiceFailureException'))).toBe(true);
    // AWS answered 200, so the call was billed even though the audio was empty.
    expect(pollyErrorUnbilled(new PollyError(200, 'EmptyAudio'))).toBe(false);
    expect(pollyErrorUnbilled(new DOMException('aborted', 'TimeoutError'))).toBe(false);
    expect(pollyErrorUnbilled(new DOMException('aborted', 'AbortError'))).toBe(false);
    expect(pollyErrorUnbilled(new TypeError('fetch failed'))).toBe(false);
    expect(pollyErrorUnbilled(undefined)).toBe(false);
  });
});

describe('pollyCredentials', () => {
  it('is null without both halves of the key', () => {
    expect(pollyCredentials({})).toBeNull();
    expect(pollyCredentials({ AWS_POLLY_ACCESS_KEY_ID: ACCESS_KEY })).toBeNull();
    expect(pollyCredentials({ AWS_POLLY_SECRET_ACCESS_KEY: SECRET })).toBeNull();
    expect(
      pollyCredentials({ AWS_POLLY_ACCESS_KEY_ID: '  ', AWS_POLLY_SECRET_ACCESS_KEY: SECRET }),
    ).toBeNull();
    expect(
      pollyCredentials({ AWS_POLLY_ACCESS_KEY_ID: ACCESS_KEY, AWS_POLLY_SECRET_ACCESS_KEY: '' }),
    ).toBeNull();
  });

  it('is null when the monthly limit is 0', () => {
    expect(pollyCredentials({ ...env, AWS_POLLY_MONTHLY_CHAR_LIMIT: '0' })).toBeNull();
    expect(pollyMonthlyCharLimit({ AWS_POLLY_MONTHLY_CHAR_LIMIT: '0' })).toBe(0);
  });

  it('reads the key, region and limit with defaults', () => {
    const creds = pollyCredentials({
      AWS_POLLY_ACCESS_KEY_ID: ` ${ACCESS_KEY} `,
      AWS_POLLY_SECRET_ACCESS_KEY: SECRET,
    });
    expect(creds).toMatchObject({
      accessKeyId: ACCESS_KEY,
      secretAccessKey: SECRET,
      region: 'us-east-1',
      monthlyCharLimit: 1_000_000,
    });
    expect(pollyCredentials({ ...env, AWS_POLLY_MONTHLY_CHAR_LIMIT: '250000' })).toMatchObject({
      region: 'eu-west-2',
      monthlyCharLimit: 250_000,
    });
    expect(pollyCredentials({ ...env, AWS_POLLY_REGION: 'evil.com/x' })?.region).toBe('us-east-1');
    expect(pollyMonthlyCharLimit({})).toBe(1_000_000);
    expect(pollyMonthlyCharLimit({ AWS_POLLY_MONTHLY_CHAR_LIMIT: '  ' })).toBe(1_000_000);
    expect(pollyMonthlyCharLimit({ AWS_POLLY_MONTHLY_CHAR_LIMIT: '2_000_000' })).toBe(2_000_000);
    expect(pollyMonthlyCharLimit({ AWS_POLLY_MONTHLY_CHAR_LIMIT: '1,000' })).toBe(1000);
  });

  it('turns Polly off when the limit is set but not a whole number', () => {
    for (const value of ['lots', '-1', '50k', '1.5', '1e6']) {
      expect(pollyMonthlyCharLimit({ AWS_POLLY_MONTHLY_CHAR_LIMIT: value })).toBe(0);
      expect(pollyCredentials({ ...env, AWS_POLLY_MONTHLY_CHAR_LIMIT: value })).toBeNull();
    }
  });

  it('does not print or serialize the secrets', () => {
    const creds = pollyCredentials(env);
    const shown = `${JSON.stringify(creds)} ${inspect(creds)} ${inspect({ creds })}`;
    expect(shown).not.toContain(ACCESS_KEY);
    expect(shown).not.toContain(SECRET);
    expect(shown).toContain('eu-west-2');
  });
});

describe('Polly calls', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const pcmResponse = (bytes: number[]) =>
    new Response(new Uint8Array(bytes), { status: 200, headers: { 'content-type': 'audio/pcm' } });

  it('posts a signed SynthesizeSpeech request and returns a WAV', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-17T08:09:10Z'));
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      pcmResponse([1, 0, 2, 0, 9]),
    );
    vi.stubGlobal('fetch', fetchMock);

    const wav = await pollySynthesize({ text: 'Hello & bye', voiceId: 'Brian', speed: 1, env });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://polly.eu-west-2.amazonaws.com/v1/speech');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      Engine: 'standard',
      OutputFormat: 'pcm',
      SampleRate: '16000',
      Text: 'Hello & bye',
      TextType: 'text',
      VoiceId: 'Brian',
    });
    const headers = init.headers as Record<string, string>;
    expect(headers['content-type']).toBe('application/json');
    expect(headers['x-amz-date']).toBe('20261117T080910Z');
    expect(headers['x-amz-content-sha256']).toMatch(/^[0-9a-f]{64}$/);
    expect(headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20261117\/eu-west-2\/polly\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
    // Same signature as signing the request by hand.
    expect(headers.authorization).toBe(
      signAwsV4({
        method: 'POST',
        host: 'polly.eu-west-2.amazonaws.com',
        path: '/v1/speech',
        headers: { 'content-type': 'application/json' },
        body: init.body as string,
        service: 'polly',
        region: 'eu-west-2',
        accessKeyId: ACCESS_KEY,
        secretAccessKey: SECRET,
        amzDate: '20261117T080910Z',
      }).authorization,
    );
    expect(JSON.stringify(init)).not.toContain(SECRET);

    // Odd trailing byte dropped, 16 kHz mono 16-bit header.
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.readUInt32LE(24)).toBe(16_000);
    expect(wav.readUInt32LE(40)).toBe(4);
    expect([...wav.subarray(44)]).toEqual([1, 0, 2, 0]);
  });

  it('uses escaped SSML when the speed is not 1 and passes the abort signal', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => pcmResponse([0, 0]));
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();
    await pollySynthesize({
      text: '<b>hi</b>',
      voiceId: 'Joanna',
      speed: 0.8,
      signal: controller.signal,
      env,
    });
    const init = fetchMock.mock.calls[0]![1];
    expect(init.signal).toBe(controller.signal);
    expect(JSON.parse(init.body as string)).toMatchObject({
      TextType: 'ssml',
      Text: '<speak><prosody rate="80%">&lt;b&gt;hi&lt;/b&gt;</prosody></speak>',
      VoiceId: 'Joanna',
    });
  });

  it('throws a scrubbed PollyError on an AWS error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ message: `The security token ${ACCESS_KEY} is invalid.` }),
            {
              status: 403,
              headers: { 'x-amzn-ErrorType': 'UnrecognizedClientException:http://internal' },
            },
          ),
      ),
    );
    const err = await pollySynthesize({ text: 'hi', voiceId: 'Brian', speed: 1, env }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(PollyError);
    expect((err as PollyError).status).toBe(403);
    expect((err as PollyError).code).toBe('UnrecognizedClientException');
    expect((err as PollyError).message).not.toContain(ACCESS_KEY);
    expect(describePollyError(err)).toBe('AWS rejected the key');
  });

  it('refuses without a key or with a strange voice, without calling AWS', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      pollySynthesize({ text: 'hi', voiceId: 'Brian', speed: 1, env: {} }),
    ).rejects.toMatchObject({
      code: 'NotConfigured',
    });
    await expect(
      pollySynthesize({ text: 'hi', voiceId: 'Brian&x=1', speed: 1, env }),
    ).rejects.toMatchObject({ code: 'InvalidVoice' });
    await expect(pollyDescribeVoices({ env: {} })).rejects.toBeInstanceOf(PollyError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects an empty audio body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => pcmResponse([])),
    );
    await expect(
      pollySynthesize({ text: 'hi', voiceId: 'Brian', speed: 1, env }),
    ).rejects.toMatchObject({ code: 'EmptyAudio' });
  });

  it('checks the key with a signed DescribeVoices', async () => {
    const fetchMock = vi.fn(
      async (_url: string, _init: RequestInit) => new Response('{"Voices":[]}', { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await expect(pollyDescribeVoices({ env })).resolves.toBeUndefined();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://polly.eu-west-2.amazonaws.com/v1/voices?Engine=standard');
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    const headers = init.headers as Record<string, string>;
    expect(headers['content-type']).toBeUndefined();
    expect(headers.authorization).toMatch(
      /Credential=AKIDEXAMPLE\/\d{8}\/eu-west-2\/polly\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, /,
    );
  });
});
