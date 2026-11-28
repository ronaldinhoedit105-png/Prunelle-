package com.prunelle.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.prunelle.app.liaoffline.LiaOfflinePlugin;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(LiaOfflinePlugin.class);
        super.onCreate(savedInstanceState);
    }
}

