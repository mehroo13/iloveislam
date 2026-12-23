'use client';
import * as R from 'react';
import { API } from '../../../quran/lib';
import { Card, SurahSelect } from './shared';
import {useT} from '../../lib/i18n';
import {Study151} from '../../lib/study151';
import {meanings155} from '../../lib/meanings155';
export default function MeaningsTool(){
 return meanings155(R,useT(),Card,SurahSelect,API,Study151)
}
