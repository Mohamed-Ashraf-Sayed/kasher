'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import JsBarcode from 'jsbarcode';
import { Printer } from 'lucide-react';
import { egp, orderNumber, statusLabels } from '@/lib/format';
import type { OnlineOrder } from '@/lib/types';
import { Button, Modal } from './ui';

function Label({order}:{order:OnlineOrder}){
  const svg=useRef<SVGSVGElement>(null);
  const shipment=order.shipment!;
  const tracking=shipment.trackingNumber!;
  useEffect(()=>{
    if(svg.current && /^DEMO-(URG|JNT)-[0-9]+$/.test(tracking)){
      JsBarcode(svg.current,tracking,{format:'CODE128',height:55,width:2,displayValue:false,margin:8});
    }
  },[tracking]);
  return <section dir="rtl" className="mx-auto max-w-[100mm] space-y-3 border-2 border-black bg-white p-5 text-sm text-black">
    <div className="flex justify-between text-lg font-bold"><span>VERO</span><span>{shipment.carrier.name}</span></div>
    <p className="border-y border-black py-2 text-center font-bold">بوليصة تجريبية فقط · غير صالحة للشحن</p>
    <div className="text-center" dir="ltr"><svg className="mx-auto h-auto max-w-full" ref={svg} aria-hidden/><b>{tracking}</b></div>
    <div className="flex justify-between"><bdi>{orderNumber(order.seq)}</bdi>{order.externalNumber&&<span>طلب الموقع #{order.externalNumber}</span>}</div>
    <div className="border-y border-dashed border-black py-3">
      <b>{order.customerName}</b> · <bdi>{order.phone}</bdi>
      <p className="mt-1 break-words">{[order.city,order.address].filter(Boolean).join('، ')}</p>
    </div>
    <p>{order.items.reduce((n,i)=>n+i.quantity,0)} قطعة · {statusLabels[order.status]}</p>
    <div className="flex justify-between text-base font-bold"><span>تحصيل عند التسليم</span><bdi>{egp(shipment.codAmount)}</bdi></div>
  </section>;
}
export function DemoWaybill({order}:{order:OnlineOrder}){
  const [open,setOpen]=useState(false);
  function print(){
    document.body.classList.add('printing-labels');
    try { window.print(); } finally { document.body.classList.remove('printing-labels'); }
  }
  return <>
    <Button size="sm" onClick={()=>setOpen(true)}><Printer className="size-4"/>البوليصة التجريبية</Button>
    {open && <>
      <Modal title="معاينة البوليصة" onClose={()=>setOpen(false)} footer={<Button variant="primary" onClick={print}>طباعة البوليصة التجريبية</Button>}>
        <Label order={order}/>
      </Modal>
      {createPortal(<div id="label-sheet" className="hidden"><Label order={order}/></div>,document.body)}
    </>}
  </>;
}
