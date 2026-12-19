import { describe, expect, it, beforeAll } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useNmea } from '@/composables/gnss/useNmea'
import {calculateNmeaChecksum} from '@/core/data/NmeaStreamParser'

const EPOCHS=6441
const LINES=88000
const sentence=(body:string)=>body+'*'+calculateNmeaChecksum(body)
function generateFixture(){
  const lines:string[]=[]
  const gsv=['GP','GA'].flatMap(talker=>Array.from({length:4},(_,i)=>{
    const sats=Array.from({length:4},(_,n)=>String(i*4+n+1).padStart(2,'0')+',40,083,46')
    return sentence('$'+talker+'GSV,4,'+(i+1)+',16,'+sats.join(','))
  }))
  const gsa=sentence('$GNGSA,A,3,01,02,03,04,05,06,07,08,09,10,11,12,1.2,0.8,1.0')
  const vtg=sentence('$GNVTG,87,T,,M,1.0,N,1.852,K,A')
  const start=Date.UTC(2025,0,1,9,23,27,800)-(EPOCHS-1)*100
  for(let i=0;i<EPOCHS;i++){
    const clock=new Date(start+i*100).toISOString().slice(11,23).replaceAll(':','')
    lines.push(...gsv,gsa,vtg,
      sentence('$GNGGA,'+clock+',3100.00,N,12100.00,E,4,32,0.8,15,M,10,M,,'),
      sentence('$GNRMC,'+clock+',A,3100.00,N,12100.00,E,1.0,87,010125,,,R'),
      sentence('$GNGST,'+clock+',0.5,0.3,0.2,0,0.3,0.2,0.1'))
    if(i<LINES-EPOCHS*13)lines.push(sentence('$GNZDA,'+clock+',01,01,2025,00,00'))
  }
  return lines
}

describe('NSat history over a 10 Hz receiver stream',()=>{
  let data:ReturnType<typeof useNmea>
  let elapsed:number
  beforeAll(()=>{
    setActivePinia(createPinia())
    data=useNmea()
    data.clearData()
    const lines=generateFixture()
    expect(lines.length).toBe(LINES)
    const start=performance.now()
    data.beginBulkImport()
    try{
      for(const line of lines)data.parseNmea(line)
    }finally{data.endBulkImport()}
    elapsed=performance.now()-start
  },30000)

  it('processes 88k verified receiver sentences within the import budget',()=>{
    expect(elapsed).toBeLessThan(8000)
    expect(data.satelliteSnrData.value.length).toBeGreaterThan(0)
  })

  it('keeps all complete 32-satellite GSV cycles with position and speed',()=>{
    const history=data.satelliteEpochHistory.value
    expect(history.length).toBe(EPOCHS)
    expect(history.getSample(EPOCHS-1)).toMatchObject({time:'09:23:27.800',total:32,complete:true})
    expect(data.positionEpochHistory.value.length).toBe(EPOCHS)
    expect(data.speedEpochHistory.value.length).toBe(EPOCHS)
    expect(data.speedEpochHistory.value.getValue('SPEED',EPOCHS-1)).not.toBeNull()
  })
})
