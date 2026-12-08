import { NextRequest, NextResponse } from 'next/server';
import { readFileSync } from 'fs';
import { join } from 'path';
import adminsData from '@/data/admins.json';
import { generateDdiCodebook } from '@/lib/ddi';
import { enrichDdiData } from '@/lib/ddiControlledVocabularies';
import {
  CmvError,
  isCmvCodebookVersion,
  validateCodebookWithCmv,
} from '@/lib/ddiCmv';
import { loadResponses } from '@/lib/saveUtils';
import { questionnaireLanguage } from '@/lib/questionnaires';
import { SurveyInstance } from '@/types';

const INSTANCES_FILE = join(process.cwd(), 'data/instances.json');

function isValidAdmin(token: string): boolean {
  return adminsData.admins.some((admin) => admin.token === token);
}

/**
 * Validate the saved DDI Codebook export with the CESSDA Metadata Validator.
 *
 * This is a server-side call: the XML is sent inline to CMV and never exposed
 * through a public URL, and the admin token stays in the browser-to-app request.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const adminToken = request.headers
    .get('authorization')
    ?.replace('Bearer ', '');

  if (!adminToken || !isValidAdmin(adminToken)) {
    return NextResponse.json({ error: 'Accès refusé' }, { status: 403 });
  }

  const version = request.nextUrl.searchParams.get('version');

  if (!isCmvCodebookVersion(version)) {
    return NextResponse.json(
      {
        error:
          'La validation CMV est disponible pour DDI Codebook 2.6 et 2.5. ' +
          "DDI 2.1 n'a pas de profil CESSDA.",
      },
      { status: 400 }
    );
  }

  const { token } = await params;

  try {
    const instancesData = JSON.parse(readFileSync(INSTANCES_FILE, 'utf8'));
    const instance = instancesData.instances.find(
      (inst: SurveyInstance) => inst.id === token
    );

    if (!instance) {
      return NextResponse.json(
        { error: 'Instance non trouvée' },
        { status: 404 }
      );
    }

    const responsesData = loadResponses(instance.token);

    if (Object.keys(responsesData).length === 0) {
      return NextResponse.json(
        { error: 'Aucune réponse trouvée' },
        { status: 404 }
      );
    }

    const responses = responsesData as Record<string, unknown>;
    const vocabulary = await enrichDdiData(responses);
    const xml = generateDdiCodebook(responses, {
      version,
      fallbackTitle: instance.name,
      lang: questionnaireLanguage(instance.questionnaire),
      vocabulary,
    });
    const result = await validateCodebookWithCmv(xml, version);

    return NextResponse.json(result, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    if (error instanceof CmvError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    }

    return NextResponse.json(
      { error: 'Erreur lors de la validation CMV' },
      { status: 500 }
    );
  }
}
