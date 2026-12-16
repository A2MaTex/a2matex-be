import { Body, Container, Head, Heading, Html, Section, Text } from '@react-email/components';
import * as React from 'react';

interface PrivateBetaReadyEmailProps {
  productName: string;
  version: string;
}

// Carries the version number and nothing else that identifies the build: no package hash,
// no release id, no download link. Whoever holds access reaches it through the Launcher.
export const PrivateBetaReadyEmail = ({ productName, version }: PrivateBetaReadyEmailProps) => (
  <Html>
    <Head>
      <title>Bản dùng thử đã sẵn sàng</title>
    </Head>
    <Body style={main}>
      <Container style={container}>
        <Text style={tertiary}>Bản dùng thử đã sẵn sàng</Text>
        <Heading style={secondary}>{productName}</Heading>
        <Section>
          <Text style={paragraph}>Phiên bản {version} đã dựng xong và phát hành.</Text>
          <Text style={paragraph}>
            Những người bạn đã mời sẽ thấy bản này trong Launcher mà không cần mời lại.
          </Text>
        </Section>
      </Container>
    </Body>
  </Html>
);

export default PrivateBetaReadyEmail;

const main = {
  backgroundColor: '#ffffff',
  fontFamily: 'HelveticaNeue,Helvetica,Arial,sans-serif',
};

const container = {
  backgroundColor: '#ffffff',
  border: '1px solid #eee',
  borderRadius: '5px',
  boxShadow: '0 5px 10px rgba(20,50,70,.2)',
  marginTop: '20px',
  maxWidth: '480px',
  margin: '0 auto',
  padding: '32px 40px 48px',
};

const tertiary = {
  color: '#0a85ea',
  fontSize: '11px',
  fontWeight: 700,
  letterSpacing: '0',
  lineHeight: '16px',
  margin: '16px 0 8px',
  textTransform: 'uppercase' as const,
};

const secondary = {
  color: '#000',
  fontSize: '20px',
  fontWeight: 600,
  lineHeight: '28px',
  margin: '0 0 16px',
};

const paragraph = {
  color: '#444',
  fontSize: '15px',
  lineHeight: '23px',
  margin: '0 0 12px',
};
