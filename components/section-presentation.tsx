import type { Key } from '@/lib/i18n';
import type { Section } from '@/lib/types';
import { EducationArt } from './art/EducationArt';
import { GeneralArt } from './art/GeneralArt';
import { KidsArt } from './art/KidsArt';

type Copy = {
  className: string;
  art: React.ReactNode;
  title: Key;
  lead: Key;
  search: Key;
  type: Key;
  noun: Key;
  nounPlural: Key;
};

export const SECTION_PRESENTATION: Record<Section, Copy> = {
  education: {
    className: 'topic--edu',
    art: <EducationArt />,
    title: 'navEdu',
    lead: 'eduDesc',
    search: 'searchEdu',
    type: 'typeEdu',
    noun: 'nounEdu',
    nounPlural: 'nounEduPlural',
  },
  general: {
    className: 'topic--acad',
    art: <GeneralArt />,
    title: 'navGeneral',
    lead: 'generalDesc',
    search: 'searchGeneral',
    type: 'typeGeneral',
    noun: 'nounGeneral',
    nounPlural: 'nounGeneralPlural',
  },
  kids: {
    className: 'topic--kids',
    art: <KidsArt />,
    title: 'navKids',
    lead: 'kidsDesc',
    search: 'searchKids',
    type: 'typeKids',
    noun: 'nounKids',
    nounPlural: 'nounKidsPlural',
  },
};
